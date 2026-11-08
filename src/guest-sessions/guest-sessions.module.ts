import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { envs } from '../config/envs.js';
import { OrdersModule } from '../orders/orders.module.js';
import { GuestSessionsController } from './guest-sessions.controller.js';
import { GuestSessionsService } from './guest-sessions.service.js';
import { GuestJwtGuard } from './guest-jwt.guard.js';
@Module({
  imports: [OrdersModule, JwtModule.register({ secret: envs.jwtSecret })],
  controllers: [GuestSessionsController],
  providers: [GuestSessionsService, GuestJwtGuard],
  exports: [GuestJwtGuard],
})
export class GuestSessionsModule {}
