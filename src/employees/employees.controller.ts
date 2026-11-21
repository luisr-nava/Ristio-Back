import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import {
  CreateEmployeeDto,
  EmployeeLoginDto,
  EmployeePasswordDto,
  EmployeeStatusDto,
  ListEmployeesDto,
  UpdateEmployeeDto,
} from './dto/employee.dto.js';
import { UpdateEmployeeShiftsDto } from './dto/employee-shifts.dto.js';
import { EmployeesService } from './employees.service.js';
import { StaffJwtGuard } from './guards/staff-jwt.guard.js';

@Controller('employees')
export class EmployeesController {
  constructor(
    private s: EmployeesService,
    private authService: AuthService,
  ) {}

  @Post('auth/login')
  async login(
    @Body() d: EmployeeLoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.s.login(d);
    this.authService.setRefreshCookie(response, session.refreshToken);

    return session.response;
  }

  @Get('auth/me')
  @UseGuards(StaffJwtGuard)
  me(@Req() r: any) {
    const { employee, restaurant } = r.staff;

    return {
      employee: {
        id: employee.id,
        firstName: employee.firstName,
        lastName: employee.lastName,
        email: employee.email,
        role: employee.role,
        isActive: employee.isActive,
        createdAt: employee.createdAt,
        updatedAt: employee.updatedAt,
      },
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        currencyCode: restaurant.currencyCode,
        timezone: restaurant.timezone,
      },
    };
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Post()
  create(@Req() r: any, @Body() d: CreateEmployeeDto) {
    return this.s.create(r.restaurant.id, d);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Get()
  list(@Req() r: any, @Query() q: ListEmployeesDto) {
    return this.s.list(r.restaurant.id, q);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Get('metrics')
  metrics(@Req() r: any) {
    return this.s.getEmployeeMetrics(r.restaurant.id);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Get(':id')
  one(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.one(r.restaurant.id, id);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Get(':id/shifts')
  shifts(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.shifts(r.restaurant.id, id);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Patch(':id/shifts')
  updateShifts(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() d: UpdateEmployeeShiftsDto,
  ) {
    return this.s.updateShifts(r.restaurant.id, id, d);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Patch(':id')
  update(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() d: UpdateEmployeeDto,
  ) {
    return this.s.update(r.restaurant.id, id, d);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Patch(':id/status')
  status(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() d: EmployeeStatusDto,
  ) {
    return this.s.status(r.restaurant.id, id, d);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Patch(':id/password')
  pass(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() d: EmployeePasswordDto,
  ) {
    return this.s.password(r.restaurant.id, id, d);
  }

  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @Delete(':id')
  del(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.archive(r.restaurant.id, id, r.user.id);
  }
}
