import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { AddTableGroupLocationsDto } from './dto/add-table-group-locations.dto.js';
import { CreateTableGroupDto } from './dto/create-table-group.dto.js';
import { MoveTableGroupDto } from './dto/move-table-group.dto.js';
import { TableGroupsService } from './table-groups.service.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';
import { Optional } from '@nestjs/common';
import { FloorsService } from '../floors/floors.service.js';

@Controller('table-groups')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class TableGroupsController {
  constructor(
    private readonly tableGroupsService: TableGroupsService,
    private readonly realtime: RealtimeService,
    @Optional() private readonly floors?: FloorsService,
  ) {}

  @Post()
  async create(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Body() dto: CreateTableGroupDto,
  ) {
    const result = await this.tableGroupsService.createTableGroup(
      request.restaurant.id,
      request.user.id,
      dto,
    );
    const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
    this.realtime.emitToRestaurant(request.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      action: 'group-created',
      group: result,
      floor,
    });
    return result;
  }

  @Patch(':id')
  async addLocations(
    @Req() request: { restaurant: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AddTableGroupLocationsDto,
  ) {
    const result = await this.tableGroupsService.addTableGroupLocations(
      request.restaurant.id,
      id,
      dto,
    );
    const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
    this.realtime.emitToRestaurant(request.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      action: 'group-updated',
      group: result,
      floor,
    });
    return result;
  }

  @Patch(':id/position')
  async move(
    @Req() request: { restaurant: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: MoveTableGroupDto,
  ) {
    const result = await this.tableGroupsService.moveTableGroup(
      request.restaurant.id,
      id,
      dto.deltaX,
      dto.deltaY,
    );
    const floor = await this.getFloorSnapshot(request.restaurant.id, result.floorId);
    this.realtime.emitToRestaurant(request.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      action: 'group-moved',
      group: result,
      floor,
    });
    return result;
  }

  @Delete(':id')
  async dissolve(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const result = await this.tableGroupsService.dissolveTableGroup(
      request.restaurant.id,
      request.user.id,
      id,
    );
    this.realtime.emitToRestaurant(request.restaurant.id, REALTIME_EVENTS.TABLE_UPDATED, {
      action: 'group-dissolved',
      group: result,
    });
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
