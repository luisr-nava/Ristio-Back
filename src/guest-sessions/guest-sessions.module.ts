import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { envs } from '../config/envs.js';
import { OrdersModule } from '../orders/orders.module.js';
import { GuestSessionsController } from './guest-sessions.controller.js';
import { GuestSessionsService } from './guest-sessions.service.js';
import { GuestJwtGuard } from './guest-jwt.guard.js';
import { QrAccessService } from './qr-access.service.js';
import { QrController } from './qr.controller.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
@Module({
  imports: [
    OrdersModule,
    IdempotencyModule,
    JwtModule.register({ secret: envs.jwtSecret }),
  ],
  controllers: [GuestSessionsController, QrController],
  providers: [GuestSessionsService, GuestJwtGuard, QrAccessService],
  exports: [GuestJwtGuard, QrAccessService],
})
export class GuestSessionsModule {}
