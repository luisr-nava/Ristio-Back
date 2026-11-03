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

@Controller('service-locations')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class ServiceLocationsController {
  constructor(
    private readonly serviceLocationsService: ServiceLocationsService,
  ) {}

  @Post()
  create(
    @Req() request: { restaurant: { id: string } },
    @Body(new CreateServiceLocationPipe())
    dto: CreateServiceLocationDto | CreateBarDto,
  ) {
    if (dto.type === ServiceLocationType.BAR) {
      return this.serviceLocationsService.createBar(
        request.restaurant.id,
        dto as CreateBarDto,
      );
    }
    return this.serviceLocationsService.createTable(
      request.restaurant.id,
      dto as CreateServiceLocationDto,
    );
  }

  @Get()
  list(
    @Req() request: { restaurant: { id: string } },
    @Query() query: ListServiceLocationsDto,
  ) {
    return this.serviceLocationsService.list(request.restaurant.id, query);
  }
  @Patch(':id') update(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateServiceLocationDto,
  ) {
    return this.serviceLocationsService.updateServiceLocation(
      request.restaurant.id,
      request.user.id,
      id,
      dto,
    );
  }
  @Delete(':id')
  remove(
    @Req() request: { restaurant: { id: string }; user: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.serviceLocationsService.removeTable(
      request.restaurant.id,
      id,
      request.user.id,
    );
  }

  @Post(':id/restore')
  restore(
    @Req() request: { restaurant: { id: string } },
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.serviceLocationsService.restoreTable(request.restaurant.id, id);
  }
}
