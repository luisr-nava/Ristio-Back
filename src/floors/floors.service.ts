import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import {
  CreateFloorDto,
  ListFloorsDto,
  UpdateFloorDto,
} from './dto/floor.dto.js';
import { Floor } from './entities/floor.entity.js';
import { IsNull } from 'typeorm';

@Injectable()
export class FloorsService {
  constructor(
    @InjectRepository(Floor) private floors: Repository<Floor>,
    private ds: DataSource,
  ) {}
  private norm(n: string) {
    return n
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('es');
  }
  async ensureDefault(manager: EntityManager, restaurantId: string) {
    await manager
      .getRepository(Floor)
      .createQueryBuilder()
      .insert()
      .into(Floor)
      .values({
        restaurantId,
        name: 'Salón principal',
        normalizedName: this.norm('Salón principal'),
        width: 1200,
        height: 800,
        sortOrder: 0,
        isDefault: true,
      })
      .orIgnore()
      .execute();
  }
  async create(restaurantId: string, d: CreateFloorDto) {
    try {
      return await this.ds.transaction(async (m) => {
        await m.getRepository(Restaurant).findOne({
          where: { id: restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        await this.ensureDefault(m, restaurantId);
        const repo = m.getRepository(Floor);
        const last = await repo
          .createQueryBuilder('floor')
          .where('floor.restaurantId=:restaurantId', { restaurantId })
          .andWhere('floor.deletedAt IS NULL')
          .orderBy('floor.sortOrder', 'DESC')
          .getOne();
        return repo.save(
          repo.create({
            restaurantId,
            name: d.name.trim(),
            normalizedName: this.norm(d.name),
            width: d.width,
            height: d.height,
            sortOrder: (last?.sortOrder ?? -1) + 1,
            isDefault: false,
          }),
        );
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'FLOOR_ALREADY_EXISTS',
          message: 'Ya existe un piso activo con ese nombre.',
        });
      throw e;
    }
  }
  async list(restaurantId: string, q: ListFloorsDto) {
    await this.ds.transaction(async (m) => {
      const r = await m.getRepository(Restaurant).findOne({
        where: { id: restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (r) await this.ensureDefault(m, restaurantId);
    });
    const p = q.page ?? 1,
      l = q.limit ?? 20,
      cols = {
        sortOrder: 'floor.sortOrder',
        name: 'floor.normalizedName',
        createdAt: 'floor.createdAt',
      } as const;
    const qb = this.floors
      .createQueryBuilder('floor')
      .where('floor.restaurantId=:restaurantId', { restaurantId });
    if (q.status === 'archived') qb.andWhere('floor.deletedAt IS NOT NULL');
    else if (q.status !== 'all') qb.andWhere('floor.deletedAt IS NULL');
    const [x, total] = await qb
      .orderBy(
        cols[(q.sortBy ?? 'sortOrder') as keyof typeof cols],
        q.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy('floor.id', 'ASC')
      .skip((p - 1) * l)
      .take(l)
      .getManyAndCount();
    const totalPages = Math.ceil(total / l);
    return {
      data: x.map((f) => ({
        id: f.id,
        name: f.name,
        width: f.width,
        height: f.height,
        sortOrder: f.sortOrder,
        isDefault: f.isDefault,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      })),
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
  async getById(restaurantId: string, id: string) {
    const floor = await this.floors.findOne({
      where: { id, restaurantId, deletedAt: IsNull() },
    });
    if (!floor)
      throw new NotFoundException({
        code: 'FLOOR_NOT_FOUND',
        message: 'Piso no encontrado.',
      });
    return {
      id: floor.id,
      name: floor.name,
      width: floor.width,
      height: floor.height,
      sortOrder: floor.sortOrder,
      isDefault: floor.isDefault,
      createdAt: floor.createdAt,
      updatedAt: floor.updatedAt,
    };
  }
  async update(restaurantId: string, id: string, dto: UpdateFloorDto) {
    try {
      const floor = await this.ds.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!floor)
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });
        if (floor.deletedAt)
          throw new ConflictException({
            code: 'FLOOR_ARCHIVED',
            message: 'El piso está archivado.',
          });
        if (dto.name !== undefined) {
          floor.name = dto.name.trim();
          floor.normalizedName = this.norm(dto.name);
        }
        if (dto.width !== undefined) floor.width = dto.width;
        if (dto.height !== undefined) floor.height = dto.height;
        return manager.getRepository(Floor).save(floor);
      });
      return {
        id: floor.id,
        name: floor.name,
        width: floor.width,
        height: floor.height,
        sortOrder: floor.sortOrder,
        isDefault: floor.isDefault,
        createdAt: floor.createdAt,
        updatedAt: floor.updatedAt,
      };
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'FLOOR_ALREADY_EXISTS',
          message: 'Ya existe un piso activo con ese nombre.',
        });
      throw error;
    }
  }
  async remove(restaurantId: string, id: string, deletedBy: string) {
    const floor = await this.ds.transaction(async (manager) => {
      const floor = await manager.getRepository(Floor).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!floor)
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
      if (floor.deletedAt)
        throw new ConflictException({
          code: 'FLOOR_ARCHIVED',
          message: 'El piso está archivado.',
        });
      floor.deletedAt = new Date();
      floor.deletedBy = deletedBy;
      return manager.getRepository(Floor).save(floor);
    });
    return {
      id: floor.id,
      name: floor.name,
      width: floor.width,
      height: floor.height,
      sortOrder: floor.sortOrder,
      isDefault: floor.isDefault,
      createdAt: floor.createdAt,
      updatedAt: floor.updatedAt,
      deletedAt: floor.deletedAt,
      deletedBy: floor.deletedBy,
    };
  }
  async restore(restaurantId: string, id: string) {
    try {
      const floor = await this.ds.transaction(async (manager) => {
        const floor = await manager
          .getRepository(Floor)
          .findOne({
            where: { id, restaurantId },
            lock: { mode: 'pessimistic_write' },
          });
        if (!floor)
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });
        if (!floor.deletedAt)
          throw new ConflictException({
            code: 'FLOOR_NOT_ARCHIVED',
            message: 'El piso no está archivado.',
          });
        floor.deletedAt = null;
        floor.deletedBy = null;
        return manager.getRepository(Floor).save(floor);
      });
      return {
        id: floor.id,
        name: floor.name,
        width: floor.width,
        height: floor.height,
        sortOrder: floor.sortOrder,
        isDefault: floor.isDefault,
        createdAt: floor.createdAt,
        updatedAt: floor.updatedAt,
      };
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'FLOOR_RESTORE_CONFLICT',
          message: 'Ya existe un piso activo con ese nombre.',
        });
      throw error;
    }
  }
}
