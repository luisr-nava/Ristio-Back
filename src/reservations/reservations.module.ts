import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { envs } from '../config/envs.js';
import { Reservation } from './entities/reservation.entity.js';
import { ReservationLocation } from './entities/reservation-location.entity.js';
import { ReservationsAccessGuard } from './reservations-access.guard.js';
import { ReservationsController } from './reservations.controller.js';
import { ReservationsService } from './reservations.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Reservation, ReservationLocation]),
    JwtModule.register({ secret: envs.jwtSecret }),
  ],
  controllers: [ReservationsController],
  providers: [ReservationsService, ReservationsAccessGuard],
})
export class ReservationsModule {}
