import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { EmployeesModule } from '../employees/employees.module.js';
import { Floor } from './entities/floor.entity.js';
import {
  FloorsController,
  OwnerOrWaiterFloorsGuard,
} from './floors.controller.js';
import { FloorsService } from './floors.service.js';
@Module({
  imports: [TypeOrmModule.forFeature([Floor]), AuthModule, EmployeesModule],
  controllers: [FloorsController],
  providers: [FloorsService, JwtAuthGuard, OwnerOrWaiterFloorsGuard],
  exports: [FloorsService],
})
export class FloorsModule {}
