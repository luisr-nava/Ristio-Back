import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { envs } from '../config/envs.js';
import { AuthModule } from '../auth/auth.module.js';
import { Employee } from './entities/employee.entity.js';
import { EmployeesController } from './employees.controller.js';
import { EmployeesService } from './employees.service.js';
import { StaffJwtGuard } from './guards/staff-jwt.guard.js';
import { StaffRolesGuard } from './guards/staff-roles.guard.js';
@Module({
  imports: [
    TypeOrmModule.forFeature([Employee]),
    AuthModule,
    JwtModule.register({
      secret: envs.jwtSecret,
      signOptions: { expiresIn: '30m' },
    }),
  ],
  controllers: [EmployeesController],
  providers: [EmployeesService, StaffJwtGuard, StaffRolesGuard],
  exports: [StaffJwtGuard, StaffRolesGuard],
})
export class EmployeesModule {}
