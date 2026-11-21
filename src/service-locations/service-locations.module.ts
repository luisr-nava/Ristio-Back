import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ServiceLocationsController } from './service-locations.controller.js';
import { ServiceLocation } from './entities/service-location.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { Employee } from '../employees/entities/employee.entity.js';
import { ServiceLocationsService } from './service-locations.service.js';
import { FloorsModule } from '../floors/floors.module.js';
import { User } from '@/auth/entities/user.entity.js';
import { Restaurant } from '@/restaurants/entities/restaurant.entity.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([ServiceLocation, Employee, User, Restaurant]),
    FloorsModule,
  ],
  controllers: [ServiceLocationsController],
  providers: [ServiceLocationsService],
})
export class ServiceLocationsModule {}
