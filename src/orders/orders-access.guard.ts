import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { envs } from '../config/envs.js';
import { User } from '../auth/entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import {
  Employee,
  EmployeeRole,
} from '../employees/entities/employee.entity.js';
import {
  Account,
  AccountServiceType,
  AccountStatus,
} from './entities/account.entity.js';
import { AccountLocation } from './entities/account-location.entity.js';
import { OrderAction } from './dto/orders.dto.js';

@Injectable()
export class OrdersAccessGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Restaurant)
    private readonly restaurants: Repository<Restaurant>,
    @InjectRepository(Employee)
    private readonly employees: Repository<Employee>,
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const token = request.headers.authorization?.replace(/^Bearer\s+/, '');
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        type?: string;
        restaurantId?: string;
        accountId?: string;
        serviceLocationId?: string;
        tokenVersion?: number;
      }>(token, { secret: envs.jwtSecret });
      if (payload.type === 'GUEST') {
        const account = await this.users.manager
          .getRepository(Account)
          .findOneBy({
            id: payload.accountId,
            restaurantId: payload.restaurantId,
            serviceType: AccountServiceType.DINE_IN,
            status: AccountStatus.OPEN,
          });
        const location = account
          ? await this.users.manager.getRepository(AccountLocation).findOneBy({
              accountId: account.id,
              serviceLocationId: payload.serviceLocationId,
            })
          : null;
        const isGuestOrderRead =
          context.getClass().name === 'OrdersController' &&
          (context.getHandler().name === 'list' ||
            context.getHandler().name === 'get') &&
          request.method === 'GET';
        const isGuestOrderCreate =
          context.getClass().name === 'OrdersController' &&
          context.getHandler().name === 'create' &&
          request.method === 'POST';
        const isGuestWaiterCall =
          context.getClass().name === 'AccountsController' &&
          context.getHandler().name === 'update' &&
          request.method === 'PATCH';
        if (
          !account ||
          !location ||
          !(isGuestOrderRead || isGuestOrderCreate || isGuestWaiterCall)
        )
          throw new ForbiddenException({
            code: 'GUEST_ACCESS_DENIED',
            message: 'No tenés permisos para realizar esta operación.',
          });
        request.guest = {
          accountId: account.id,
          restaurantId: account.restaurantId,
          serviceLocationId: payload.serviceLocationId,
        };
        request.restaurant = { id: account.restaurantId };
        return true;
      }
      if (payload.type === 'staff') {
        const employee = await this.employees.findOne({
          where: {
            id: payload.sub,
            restaurantId: payload.restaurantId,
            tokenVersion: payload.tokenVersion,
          },
          relations: { restaurant: true },
        });
        if (!employee || !employee.isActive || employee.deletedAt)
          throw new Error();
        const isAccounts = context.getClass().name === 'AccountsController';
        const isOrders = context.getClass().name === 'OrdersController';
        const kitchenWrite =
          request.method === 'PATCH' &&
          Object.keys(request.body ?? {}).every(
            (key) => key === 'kitchenStatus',
          );
        const fulfillmentWrite =
          request.method === 'PATCH' &&
          request.body?.action === OrderAction.FULFILL;
        if (
          (isAccounts && employee.role !== EmployeeRole.WAITER) ||
          (isOrders && fulfillmentWrite) ||
          (isOrders &&
            employee.role === EmployeeRole.WAITER &&
            request.method === 'PATCH') ||
          (isOrders &&
            employee.role === EmployeeRole.KITCHEN &&
            request.method !== 'GET' &&
            !kitchenWrite) ||
          (isOrders &&
            ![EmployeeRole.WAITER, EmployeeRole.KITCHEN].includes(
              employee.role,
            ))
        )
          throw new ForbiddenException({
            code: 'STAFF_ACCESS_DENIED',
            message: 'No tenés permisos para realizar esta operación.',
          });
        request.restaurant = employee.restaurant;
        request.user = { id: employee.id };
        request.staff = { employee, restaurant: employee.restaurant };
        return true;
      }
      const user = await this.users.findOneBy({ id: payload.sub });
      const restaurant = user
        ? await this.restaurants.findOneBy({ ownerId: user.id })
        : null;
      if (!user || !user.isActive || !user.isVerify || !restaurant)
        throw new Error();
      request.user = user;
      request.restaurant = restaurant;
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException('Sesión inválida o vencida.');
    }
  }
}
