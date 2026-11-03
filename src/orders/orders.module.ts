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
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Account,
      AccountLocation,
      Order,
      OrderItem,
      User,
      Restaurant,
    ]),
  ],
  controllers: [AccountsController, OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
