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
  CreateAccountDto,
  ListAccountsDto,
  UpdateAccountDto,
} from './dto/orders.dto.js';
import { OrdersService } from './orders.service.js';
@Controller('accounts')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class AccountsController {
  constructor(private readonly service: OrdersService) {}
  @Post() create(@Req() r: any, @Body() dto: CreateAccountDto) {
    return this.service.createAccount(r.restaurant.id, r.user.id, dto);
  }
  @Get() list(@Req() r: any, @Query() q: ListAccountsDto) {
    return this.service.listAccounts(r.restaurant.id, q);
  }
  @Get(':id') get(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getAccount(r.restaurant.id, id);
  }
  @Patch(':id') update(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.service.updateAccount(r.restaurant.id, id, r.user.id, dto);
  }
}
