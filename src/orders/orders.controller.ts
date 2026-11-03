import {
  Body,
  Controller,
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
  CreateOrderDto,
  ListOrdersDto,
  UpdateOrderDto,
} from './dto/orders.dto.js';
import { OrdersService } from './orders.service.js';
@Controller('orders')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class OrdersController {
  constructor(private readonly service: OrdersService) {}
  @Post() create(@Req() r: any, @Body() dto: CreateOrderDto) {
    return this.service.createOrder(r.restaurant.id, r.user.id, dto);
  }
  @Get() list(@Req() r: any, @Query() q: ListOrdersDto) {
    return this.service.listOrders(r.restaurant.id, q);
  }
  @Get(':id') get(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getOrder(r.restaurant.id, id);
  }
  @Patch(':id') update(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    return this.service.updateOrder(r.restaurant.id, id, dto);
  }
}
