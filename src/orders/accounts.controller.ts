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
import { OrdersAccessGuard } from './orders-access.guard.js';
import {
  CreateAccountDto,
  ListAccountsDto,
  UpdateAccountDto,
} from './dto/orders.dto.js';
import { OrdersService } from './orders.service.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';
@Controller('accounts')
@UseGuards(OrdersAccessGuard)
export class AccountsController {
  constructor(
    private readonly service: OrdersService,
    private readonly realtime: RealtimeService,
  ) {}
  @Post() async create(@Req() r: any, @Body() dto: CreateAccountDto) {
    const result = await this.service.createAccount(r.restaurant.id, r.user.id, dto);
    this.realtime.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.ACCOUNT_OPENED, {
      accountId: result.id,
      serviceLocationIds: dto.serviceLocationIds ?? [],
      barSeatId: dto.barSeatId ?? null,
    });
    return result;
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
    return this.updateAndEmit(r, id, dto);
  }

  private async updateAndEmit(r: any, id: string, dto: UpdateAccountDto) {
    const result = await this.service.updateAccount(
      r.restaurant.id,
      id,
      r.user?.id ?? null,
      dto,
      r.guest,
    );
    this.realtime.emitToRestaurant(
      r.restaurant.id,
      dto.status === 'CLOSED'
        ? REALTIME_EVENTS.ACCOUNT_CLOSED
        : REALTIME_EVENTS.ACCOUNT_UPDATED,
      {
        accountId: result.id,
        status: result.status,
        waiterCallStatus: result.waiterCallStatus,
      },
    );
    if (r.guest && dto.waiterCallStatus === 'PENDING') {
      this.realtime.emitToAccount(result.id, REALTIME_EVENTS.WAITER_CALLED, {
        restaurantId: r.restaurant.id,
        serviceLocationId: r.guest.serviceLocationId,
      });
    }
    return result;
  }
}
