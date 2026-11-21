import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { DataSource, Repository } from 'typeorm';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import {
  CreateEmployeeDto,
  EmployeeLoginDto,
  EmployeePasswordDto,
  EmployeeStatusDto,
  ListEmployeesDto,
  UpdateEmployeeDto,
} from './dto/employee.dto.js';
import { UpdateEmployeeShiftsDto } from './dto/employee-shifts.dto.js';
import {
  Employee,
  EmployeeRole,
  type EmployeeShifts,
} from './entities/employee.entity.js';
import { AuthService } from '../auth/auth.service.js';
import { OPENING_HOUR_DAYS } from '../restaurants/entities/restaurant.entity.js';

@Injectable()
export class EmployeesService {
  constructor(
    @InjectRepository(Employee) private repo: Repository<Employee>,
    private ds: DataSource,
    private authService: AuthService,
  ) {}

  private email(e: string) {
    return e.trim().toLowerCase();
  }

  private out(e: Employee) {
    return {
      id: e.id,
      firstName: e.firstName,
      lastName: e.lastName,
      email: e.email,
      role: e.role,
      isActive: e.isActive,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    };
  }

  async create(r: string, d: CreateEmployeeDto) {
    try {
      const e = this.repo.create({
        ...d,
        email: this.email(d.email),
        normalizedEmail: this.email(d.email),
        passwordHash: await bcrypt.hash(d.password, 10),
        restaurantId: r,
      });

      return this.out(await this.repo.save(e));
    } catch (e) {
      if ((e as any).code === '23505') {
        throw new ConflictException({
          code: 'EMPLOYEE_EMAIL_ALREADY_EXISTS',
          message: 'Ya existe un empleado activo con ese correo.',
        });
      }

      throw e;
    }
  }

  async list(r: string, q: ListEmployeesDto) {
    const p = q.page ?? 1;
    const l = q.limit ?? 20;

    const qb = this.repo
      .createQueryBuilder('e')
      .where('e.restaurantId=:r', { r });

    if (q.status === 'archived') {
      qb.andWhere('e.deletedAt IS NOT NULL');
    } else if (q.status === 'inactive') {
      qb.andWhere('e.deletedAt IS NULL AND e.isActive=false');
    } else if (q.status !== 'all') {
      qb.andWhere('e.deletedAt IS NULL AND e.isActive=true');
    }

    if (q.role) {
      qb.andWhere('e.role=:role', { role: q.role });
    }

    if (q.search) {
      qb.andWhere(
        '(LOWER(e.firstName) LIKE :s OR LOWER(e.lastName) LIKE :s OR e.normalizedEmail LIKE :s)',
        { s: `%${q.search.trim().toLowerCase()}%` },
      );
    }

    const cols = {
      firstName: 'e.firstName',
      lastName: 'e.lastName',
      createdAt: 'e.createdAt',
    } as const;

    const [x, total] = await qb
      .orderBy(
        cols[q.sortBy ?? 'firstName'],
        q.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy('e.id', 'ASC')
      .skip((p - 1) * l)
      .take(l)
      .getManyAndCount();

    const totalPages = Math.ceil(total / l);

    return {
      data: x.map((e) => this.out(e)),
      meta: {
        page: p,
        limit: l,
        total,
        totalPages,
        hasNextPage: p < totalPages,
        hasPreviousPage: p > 1,
      },
    };
  }

  async getEmployeeMetrics(restaurantId: string) {
    const metrics = await this.repo
      .createQueryBuilder('e')
      .select('COUNT(*) FILTER (WHERE e.role = :waiterRole)', 'totalWaiters')
      .addSelect(
        'COUNT(*) FILTER (WHERE e.role = :kitchenRole)',
        'totalKitchen',
      )
      .addSelect('COUNT(*) FILTER (WHERE e.isActive = true)', 'activeEmployees')
      .addSelect(
        'COUNT(*) FILTER (WHERE e.isActive = false)',
        'inactiveEmployees',
      )
      .where('e.restaurantId = :restaurantId', { restaurantId })
      .andWhere('e.deletedAt IS NULL')
      .setParameters({
        waiterRole: EmployeeRole.WAITER,
        kitchenRole: EmployeeRole.KITCHEN,
      })
      .getRawOne<{
        totalWaiters: string;
        totalKitchen: string;
        activeEmployees: string;
        inactiveEmployees: string;
      }>();

    return {
      totalWaiters: Number(metrics?.totalWaiters ?? 0),
      totalKitchen: Number(metrics?.totalKitchen ?? 0),
      activeEmployees: Number(metrics?.activeEmployees ?? 0),
      inactiveEmployees: Number(metrics?.inactiveEmployees ?? 0),
    };
  }

  async one(r: string, id: string) {
    return this.out(await this.find(r, id));
  }

  async shifts(r: string, id: string) {
    const employee = await this.find(r, id);

    return {
      employeeId: employee.id,
      shifts: employee.shifts ?? [],
    };
  }

  async updateShifts(r: string, id: string, dto: UpdateEmployeeShiftsDto) {
    const employee = await this.find(r, id);

    this.validateShifts(dto.shifts);
    employee.shifts = dto.shifts.map((day) => ({
      day: day.day,
      periods: day.periods.map((period) => ({ ...period })),
    }));

    const savedEmployee = await this.repo.save(employee);

    return {
      employeeId: savedEmployee.id,
      shifts: savedEmployee.shifts,
    };
  }

  async update(r: string, id: string, d: UpdateEmployeeDto) {
    const e = await this.find(r, id);

    if (d.email) {
      e.email = this.email(d.email);
      e.normalizedEmail = e.email;
    }

    if (d.firstName) {
      e.firstName = d.firstName.trim();
    }

    if (d.lastName) {
      e.lastName = d.lastName.trim();
    }

    if (d.role) {
      e.role = d.role;
    }

    return this.out(await this.repo.save(e));
  }

  async status(r: string, id: string, d: EmployeeStatusDto) {
    const e = await this.find(r, id);

    e.isActive = d.isActive;
    e.tokenVersion++;

    return this.out(await this.repo.save(e));
  }

  async password(r: string, id: string, d: EmployeePasswordDto) {
    const e = await this.find(r, id);

    e.passwordHash = await bcrypt.hash(d.password, 10);
    e.tokenVersion++;

    await this.repo.save(e);

    return { message: 'Contraseña actualizada correctamente.' };
  }

  async archive(r: string, id: string, by: string) {
    const e = await this.find(r, id);

    if (e.deletedAt) {
      throw new BadRequestException({
        code: 'EMPLOYEE_ARCHIVED',
        message: 'El empleado ya está archivado.',
      });
    }

    e.deletedAt = new Date();
    e.deletedBy = by;
    e.isActive = false;
    e.tokenVersion++;

    return this.out(await this.repo.save(e));
  }

  async login(d: EmployeeLoginDto) {
    const restaurant = await this.ds
      .getRepository(Restaurant)
      .findOneBy({ employeeLoginUuid: d.employeeLoginUuid });

    if (!restaurant) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Correo electrónico o contraseña incorrectos.',
      });
    }

    const e = await this.repo.findOne({
      where: {
        restaurantId: restaurant.id,
        normalizedEmail: this.email(d.email),
      },
    });

    if (
      !e ||
      e.deletedAt ||
      !e.isActive ||
      !(await bcrypt.compare(d.password, e.passwordHash))
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Correo electrónico o contraseña incorrectos.',
      });
    }

    return this.authService.createStaffLoginSession(e, restaurant);
  }

  async me(id: string) {
    const e = await this.repo.findOne({
      where: { id },
      relations: { restaurant: true },
    });

    if (!e || e.deletedAt || !e.isActive) {
      throw new UnauthorizedException();
    }

    return {
      employee: this.out(e),
      restaurant: {
        id: e.restaurant.id,
        name: e.restaurant.name,
        currencyCode: e.restaurant.currencyCode,
        timezone: e.restaurant.timezone,
      },
    };
  }

  private async find(r: string, id: string) {
    const e = await this.repo.findOneBy({ id, restaurantId: r });

    if (!e) {
      throw new NotFoundException({
        code: 'EMPLOYEE_NOT_FOUND',
        message: 'Empleado no encontrado.',
      });
    }

    return e;
  }

  private validateShifts(
    value: UpdateEmployeeShiftsDto['shifts'],
  ): asserts value is EmployeeShifts {
    if (!Array.isArray(value) || value.length !== OPENING_HOUR_DAYS.length) {
      throw new BadRequestException({
        code: 'INVALID_EMPLOYEE_SHIFTS',
        message: 'Debés configurar exactamente los siete días de la semana.',
      });
    }

    const seenDays = new Set<string>();

    for (const entry of value) {
      if (
        !entry ||
        !OPENING_HOUR_DAYS.includes(entry.day) ||
        seenDays.has(entry.day) ||
        !Array.isArray(entry.periods)
      ) {
        throw new BadRequestException({
          code: 'INVALID_EMPLOYEE_SHIFTS',
          message: 'Los días y turnos no son válidos.',
        });
      }

      seenDays.add(entry.day);

      for (const period of entry.periods) {
        if (period.start === period.end) {
          throw new BadRequestException({
            code: 'INVALID_EMPLOYEE_SHIFTS',
            message: 'Un turno debe tener una duración positiva.',
          });
        }
      }
    }

    if (seenDays.size !== OPENING_HOUR_DAYS.length) {
      throw new BadRequestException({
        code: 'INVALID_EMPLOYEE_SHIFTS',
        message: 'Debés incluir cada día de la semana una sola vez.',
      });
    }
  }
}
