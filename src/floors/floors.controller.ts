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
import {
  CreateFloorDto,
  ListFloorsDto,
  UpdateFloorDto,
} from './dto/floor.dto.js';
import { FloorsService } from './floors.service.js';
@Controller('floors')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class FloorsController {
  constructor(private s: FloorsService) {}
  @Post() create(@Req() r: any, @Body() d: CreateFloorDto) {
    return this.s.create(r.restaurant.id, d);
  }
  @Get() list(@Req() r: any, @Query() q: ListFloorsDto) {
    return this.s.list(r.restaurant.id, q);
  }
  @Get(':id') get(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.getById(r.restaurant.id, id);
  }
  @Patch(':id') update(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() d: UpdateFloorDto,
  ) {
    return this.s.update(r.restaurant.id, id, d);
  }
  @Delete(':id') remove(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.remove(r.restaurant.id, id, r.user.id);
  }
  @Post(':id/restore') restore(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.s.restore(r.restaurant.id, id);
  }
}
