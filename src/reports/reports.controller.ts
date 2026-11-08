import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { ReportsQueryDto } from './dto/reports-query.dto.js';
import { ReportsService } from './reports.service.js';

@Controller('reports')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get()
  get(@Req() request: any, @Query() query: ReportsQueryDto) {
    return this.reportsService.get(request.restaurant.id, query);
  }
}
