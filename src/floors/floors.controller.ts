import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom, isObservable } from 'rxjs';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import type { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { EmployeeRole } from '../employees/entities/employee.entity.js';
import type { Employee } from '../employees/entities/employee.entity.js';
import { StaffJwtGuard } from '../employees/guards/staff-jwt.guard.js';
import { StaffRoles, StaffRolesGuard } from '../employees/guards/staff-roles.guard.js';
import {
  CreateFloorDto,
  ListFloorsDto,
  UpdateFloorDto,
} from './dto/floor.dto.js';
import { FloorsService } from './floors.service.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';

type FloorsRequest = {
  restaurant?: Restaurant;
  staff?: {
    employee: Employee;
    restaurant: Restaurant;
  };
};

@Injectable()
export class OwnerOrWaiterFloorsGuard implements CanActivate {
  constructor(
    private readonly ownerJwtGuard: JwtAuthGuard,
    private readonly onboardingCompletedGuard: OnboardingCompletedGuard,
    private readonly restaurantOwnerGuard: RestaurantOwnerGuard,
    private readonly staffJwtGuard: StaffJwtGuard,
    private readonly staffRolesGuard: StaffRolesGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FloorsRequest>();

    try {
      await this.runGuard(this.staffJwtGuard, context);

      if (request.staff?.employee.role !== EmployeeRole.WAITER) {
        throw new ForbiddenException({
          code: 'STAFF_ACCESS_DENIED',
          message: 'No tenés permisos para consultar los pisos.',
        });
      }

      await this.runGuard(this.staffRolesGuard, context);
      request.restaurant = request.staff.restaurant;
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw error;
      }
      if (!(error instanceof UnauthorizedException)) {
        throw error;
      }
    }

    await this.runGuard(this.ownerJwtGuard, context);
    await this.runGuard(this.onboardingCompletedGuard, context);
    await this.runGuard(this.restaurantOwnerGuard, context);
    return true;
  }

  private async runGuard(
    guard: CanActivate,
    context: ExecutionContext,
  ): Promise<boolean> {
    const result = guard.canActivate(context);
    return isObservable(result)
      ? firstValueFrom(result)
      : await Promise.resolve(result);
  }
}

@Controller('floors')
export class FloorsController {
  constructor(
    private s: FloorsService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  @StaffRoles(EmployeeRole.WAITER)
  @UseGuards(OwnerOrWaiterFloorsGuard)
  list(@Req() r: any, @Query() q: ListFloorsDto) {
    return this.s.list(r.restaurant.id, q);
  }

  @Get(':id')
  @StaffRoles(EmployeeRole.WAITER)
  @UseGuards(OwnerOrWaiterFloorsGuard)
  get(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.getById(r.restaurant.id, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  async create(@Req() r: any, @Body() d: CreateFloorDto) {
    const result = await this.s.create(r.restaurant.id, d);
    this.realtime.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      floorId: result.id,
      action: 'created',
      floor: result,
    });
    return result;
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  async update(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() d: UpdateFloorDto,
  ) {
    const result = await this.s.update(r.restaurant.id, id, d);
    this.realtime.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      floorId: id,
      action: 'updated',
      floor: result,
    });
    return result;
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  async remove(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const result = await this.s.remove(r.restaurant.id, id, r.user.id);
    this.realtime.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      floorId: id,
      action: 'archived',
      floor: result,
    });
    return result;
  }

  @Post(':id/restore')
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  async restore(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const result = await this.s.restore(r.restaurant.id, id);
    this.realtime.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      floorId: id,
      action: 'restored',
      floor: result,
    });
    return result;
  }
}
