import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { envs } from '../config/envs.js';
import { User } from '../auth/entities/user.entity.js';
import {
  Employee,
  EmployeeRole,
} from '../employees/entities/employee.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';

@Injectable()
export class ReservationsAccessGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly dataSource: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = request.headers.authorization?.replace(/^Bearer\s+/, '');
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        type?: string;
        restaurantId?: string;
        tokenVersion?: number;
      }>(token, { secret: envs.jwtSecret });
      const isRead = request.method === 'GET';

      if (payload.type === 'staff') {
        const employee = await this.dataSource.getRepository(Employee).findOne({
          where: {
            id: payload.sub,
            restaurantId: payload.restaurantId,
            tokenVersion: payload.tokenVersion,
          },
          relations: { restaurant: true },
        });
        if (
          !employee ||
          !employee.isActive ||
          employee.deletedAt ||
          employee.role !== EmployeeRole.WAITER
        ) {
          throw new ForbiddenException({
            code: 'STAFF_ACCESS_DENIED',
            message: 'No tenés permisos para operar reservas.',
          });
        }
        if (!isRead) {
          throw new ForbiddenException({
            code: 'STAFF_ACCESS_DENIED',
            message: 'No tenés permisos para modificar reservas.',
          });
        }
        request.restaurant = employee.restaurant;
        request.user = { id: employee.id };
        request.staff = { employee, restaurant: employee.restaurant };
        return true;
      }

      if (payload.type) {
        throw new ForbiddenException({
          code: 'RESERVATION_ACCESS_DENIED',
          message: 'No tenés permisos para operar reservas.',
        });
      }

      const user = await this.dataSource.getRepository(User).findOneBy({
        id: payload.sub,
      });
      const restaurant = user
        ? await this.dataSource
            .getRepository(Restaurant)
            .findOneBy({ ownerId: user.id })
        : null;
      if (!user || !user.isActive || !user.isVerify || !restaurant) {
        throw new Error();
      }
      request.user = user;
      request.restaurant = restaurant;
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException('Sesión inválida o vencida.');
    }
  }
}
