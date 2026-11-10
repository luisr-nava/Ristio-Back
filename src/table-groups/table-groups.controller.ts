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

@Controller('table-groups')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class TableGroupsController {
  constructor(private readonly tableGroupsService: TableGroupsService) {}

  @Post()
  create(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Body() dto: CreateTableGroupDto,
  ) {
    return this.tableGroupsService.createTableGroup(
      request.restaurant.id,
      request.user.id,
      dto,
    );
  }

  @Patch(':id')
  addLocations(
    @Req() request: { restaurant: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AddTableGroupLocationsDto,
  ) {
    return this.tableGroupsService.addTableGroupLocations(
      request.restaurant.id,
      id,
      dto,
    );
  }

  @Patch(':id/position')
  move(
    @Req() request: { restaurant: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: MoveTableGroupDto,
  ) {
    return this.tableGroupsService.moveTableGroup(
      request.restaurant.id,
      id,
      dto.deltaX,
      dto.deltaY,
    );
  }

  @Delete(':id')
  dissolve(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.tableGroupsService.dissolveTableGroup(
      request.restaurant.id,
      request.user.id,
      id,
    );
  }
}
