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
import { FloorsService } from '../floors/floors.service.js';
@Controller('accounts')
@UseGuards(OrdersAccessGuard)
export class AccountsController {
  constructor(
    private readonly service: OrdersService,
    private readonly realtime: RealtimeService,
    private readonly floors?: FloorsService,
  ) {}
  @Post() async create(@Req() r: any, @Body() dto: CreateAccountDto) {
    const result = await this.service.createAccount(r.restaurant.id, r.user.id, dto);
    const account = await this.getRealtimeAccount(
      r.restaurant.id,
      result.id,
      result,
    );
    const floors = await this.getRealtimeFloors(
      r.restaurant.id,
      await this.getRealtimeAccountFloorIds(r.restaurant.id, result.id),
    );
    this.realtime.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.ACCOUNT_OPENED, {
      accountId: result.id,
      serviceLocationIds: dto.serviceLocationIds ?? [],
      barSeatId: dto.barSeatId ?? null,
      action: 'opened',
      account,
      floors,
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
    const previousFloorIds = await this.getRealtimeAccountFloorIds(
      r.restaurant.id,
      id,
    );
    const result = await this.service.updateAccount(
      r.restaurant.id,
      id,
      r.user?.id ?? null,
      dto,
      r.guest,
    );
    const account = await this.getRealtimeAccount(
      r.restaurant.id,
      result.id,
      result,
    );
    const floors = await this.getRealtimeFloors(
      r.restaurant.id,
      [...new Set([
        ...previousFloorIds,
        ...(await this.getRealtimeAccountFloorIds(
          r.restaurant.id,
          result.id,
        )),
      ])],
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
        action: dto.status === 'CLOSED' ? 'closed' : 'updated',
        account,
        floors,
      },
    );
    if (r.guest && dto.waiterCallStatus === 'PENDING') {
      this.realtime.emitToAccount(result.id, REALTIME_EVENTS.WAITER_CALLED, {
        restaurantId: r.restaurant.id,
        serviceLocationId: r.guest.serviceLocationId,
        action: 'called',
        account,
        floors,
      });
    }
    return result;
  }

  private async getRealtimeFloors(restaurantId: string, floorIds: string[]) {
    if (!this.floors || !floorIds.length) {
      return [];
    }

    try {
      return await Promise.all(
        floorIds.map((floorId) => this.floors!.getById(restaurantId, floorId)),
      );
    } catch {
      return [];
    }
  }

  private async getRealtimeAccount(
    restaurantId: string,
    accountId: string,
    fallback: unknown,
  ) {
    try {
      return await this.service.getAccount(restaurantId, accountId);
    } catch {
      return fallback;
    }
  }

  private async getRealtimeAccountFloorIds(
    restaurantId: string,
    accountId: string,
  ) {
    try {
      return await this.service.getAccountFloorIds(restaurantId, accountId);
    } catch {
      return [];
    }
  }
}
