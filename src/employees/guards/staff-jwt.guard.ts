import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Employee } from '../entities/employee.entity.js';

@Injectable()
export class StaffJwtGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      const request = context.switchToHttp().getRequest();
      const token = request.headers.authorization?.replace(/^Bearer\s+/, '');
      const payload = await this.jwtService.verifyAsync<{
        sub?: string;
        restaurantId?: string;
        type?: string;
        tokenVersion?: number;
      }>(token);

      if (
        !payload.sub ||
        !payload.restaurantId ||
        !Number.isInteger(payload.tokenVersion) ||
        payload.type !== 'staff'
      ) {
        throw new Error('Invalid staff payload');
      }

      const employee = await this.employeeRepository.findOne({
        where: { id: payload.sub, restaurantId: payload.restaurantId },
        relations: { restaurant: true },
      });
      if (
        !employee ||
        !employee.isActive ||
        employee.deletedAt ||
        employee.tokenVersion !== payload.tokenVersion
      ) {
        throw new Error('Revoked staff session');
      }

      request.staff = { employee, restaurant: employee.restaurant };
      return true;
    } catch {
      throw new UnauthorizedException('Sesión de empleado inválida o vencida.');
    }
  }
}
