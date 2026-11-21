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
  UseGuards,
} from '@nestjs/common';
import { Optional } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { CreateServiceLocationDto } from './dto/create-service-location.dto.js';
import { ServiceLocationsService } from './service-locations.service.js';
import { ListServiceLocationsDto } from './dto/list-service-locations.dto.js';
import { UpdateServiceLocationDto } from './dto/update-service-location.dto.js';
import { CreateBarDto } from './dto/create-bar.dto.js';
import { ServiceLocationType } from './entities/service-location.entity.js';
import { CreateServiceLocationPipe } from './pipes/create-service-location.pipe.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';
import { FloorsService } from '../floors/floors.service.js';

@Controller('service-locations')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class ServiceLocationsController {
  constructor(
    private readonly serviceLocationsService: ServiceLocationsService,
    private readonly realtime: RealtimeService,
    @Optional() private readonly floors?: FloorsService,
  ) {}

  @Post()
  async create(
    @Req() request: { restaurant: { id: string } },
    @Body(new CreateServiceLocationPipe())
    dto: CreateServiceLocationDto | CreateBarDto,
  ) {
    if (dto.type === ServiceLocationType.BAR) {
      const result = await this.serviceLocationsService.createBar(
        request.restaurant.id,
        dto as CreateBarDto,
      );
      const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
      this.realtime.emitToRestaurant(
        request.restaurant.id,
        REALTIME_EVENTS.TABLE_UPDATED,
        { action: 'created', location: result, floor },
      );
      return result;
    }
    const result = await this.serviceLocationsService.createTable(
      request.restaurant.id,
      dto as CreateServiceLocationDto,
    );
    const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
    this.realtime.emitToRestaurant(
      request.restaurant.id,
      REALTIME_EVENTS.TABLE_UPDATED,
      { action: 'created', location: result, floor },
    );
    return result;
  }

  @Get()
  list(
    @Req() request: { restaurant: { id: string } },
    @Query() query: ListServiceLocationsDto,
  ) {
    return this.serviceLocationsService.list(request.restaurant.id, query);
  }
  @Patch(':id') async update(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateServiceLocationDto,
  ) {
    const result = await this.serviceLocationsService.updateServiceLocation(
      request.restaurant.id,
      request.user.id,
      id,
      dto,
    );
    const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
    this.realtime.emitToRestaurant(
      request.restaurant.id,
      REALTIME_EVENTS.TABLE_UPDATED,
      { action: 'updated', locationId: id, location: result, floor },
    );
    return result;
  }
  @Delete(':id')
  async remove(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const result = await this.serviceLocationsService.removeTable(
      request.restaurant.id,
      id,
      request.user.id,
    );
    this.realtime.emitToRestaurant(
      request.restaurant.id,
      REALTIME_EVENTS.TABLE_UPDATED,
      { action: 'archived', locationId: id, location: result },
    );
    return result;
  }

  @Post(':id/restore')
  async restore(
    @Req() request: { restaurant: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const result = await this.serviceLocationsService.restoreTable(
      request.restaurant.id,
      id,
    );
    const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
    this.realtime.emitToRestaurant(
      request.restaurant.id,
      REALTIME_EVENTS.TABLE_UPDATED,
      { action: 'restored', locationId: id, location: result, floor },
    );
    return result;
  }

  private async getFloorSnapshot(restaurantId: string, floorId?: string) {
    if (!this.floors || !floorId) return null;
    try {
      return await this.floors.getById(restaurantId, floorId);
    } catch {
      return null;
    }
  }
}
