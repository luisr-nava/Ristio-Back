import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Account } from './entities/account.entity.js';
import { AccountLocation } from './entities/account-location.entity.js';
import { Order } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import { AccountsController } from './accounts.controller.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { User } from '../auth/entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { Employee } from '../employees/entities/employee.entity.js';
import { JwtModule } from '@nestjs/jwt';
import { envs } from '../config/envs.js';
import { OrdersAccessGuard } from './orders-access.guard.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import { FloorsModule } from '../floors/floors.module.js';
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Account,
      AccountLocation,
      Order,
      OrderItem,
      User,
      Restaurant,
      Employee,
    ]),
    JwtModule.register({ secret: envs.jwtSecret }),
    IdempotencyModule,
    FloorsModule,
  ],
  controllers: [AccountsController, OrdersController],
  providers: [OrdersService, OrdersAccessGuard],
  exports: [OrdersService],
})
export class OrdersModule {}
