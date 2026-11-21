import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Optional,
  Headers,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { OrdersAccessGuard } from './orders-access.guard.js';
import {
  CreateOrderDto,
  ListOrdersDto,
  UpdateOrderDto,
} from './dto/orders.dto.js';
import { OrdersService } from './orders.service.js';
import {
  REALTIME_EVENTS,
  RealtimeService,
} from '../realtime/realtime.service.js';
import { FloorsService } from '../floors/floors.service.js';

type OrdersRequest = {
  restaurant: { id: string };
  user?: { id: string };
  guest?: {
    accountId: string;
    restaurantId: string;
    serviceLocationId: string;
  };
};

@Controller('orders')
@UseGuards(OrdersAccessGuard)
export class OrdersController {
  constructor(
    private readonly service: OrdersService,
    private readonly realtime?: RealtimeService,
    @Optional() private readonly floors?: FloorsService,
  ) {}
  @Post()
  create(
    @Req() r: OrdersRequest,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (r.guest) {
      if (dto.accountId || dto.account)
        throw new ForbiddenException({
          code: 'GUEST_ACCOUNT_FORBIDDEN',
          message: 'La cuenta se obtiene desde la sesión.',
        });
      return this.service
        .createGuestOrder(
          r.restaurant.id,
          r.guest.accountId,
          dto,
          r.guest.serviceLocationId,
          idempotencyKey,
        )
        .then(async (result) => {
          const order = await this.getRealtimeOrder(
            r.restaurant.id,
            result.id,
            result,
          );
          const floors = await this.getRealtimeFloors(
            r.restaurant.id,
            await this.getAccountFloorIds(r.restaurant.id, result.accountId),
          );
          this.emitOrderCreated(r.restaurant.id, result, 'guest', order, floors);
          return result;
        });
    }
    return this.service
      .createOrder(r.restaurant.id, r.user!.id, dto)
      .then(async (result) => {
        const order = await this.getRealtimeOrder(
          r.restaurant.id,
          result.id,
          result,
        );
        const floors = await this.getRealtimeFloors(
          r.restaurant.id,
          await this.getAccountFloorIds(r.restaurant.id, result.accountId),
        );
        this.emitOrderCreated(
          r.restaurant.id,
          result,
          'authenticated',
          order,
          floors,
        );
        return result;
      });
  }
  @Get() list(@Req() r: OrdersRequest, @Query() q: ListOrdersDto) {
    return this.service.listOrders(r.restaurant.id, q, r.guest?.accountId);
  }
  @Get(':id') get(
    @Req() r: OrdersRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getOrder(r.restaurant.id, id, r.guest?.accountId);
  }
  @Patch(':id') async update(
    @Req() r: OrdersRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    const result = await this.service.updateOrder(r.restaurant.id, id, dto);
    if (result.didChange) {
      const order = await this.getRealtimeOrder(
        r.restaurant.id,
        result.order.id,
        result.order,
      );
      const floors = await this.getRealtimeFloors(
        r.restaurant.id,
        await this.getAccountFloorIds(
          r.restaurant.id,
          result.order.accountId,
        ),
      );
      const payload = {
        orderId: result.order.id,
        accountId: result.order.accountId,
        kitchenStatus: result.order.kitchenStatus,
        action: 'updated',
        order,
        floors,
      };
      this.realtime?.emitToRestaurant(
        r.restaurant.id,
        REALTIME_EVENTS.ORDER_UPDATED,
        payload,
      );
      this.realtime?.emitToAccount(
        result.order.accountId,
        REALTIME_EVENTS.ORDER_UPDATED,
        {
          restaurantId: r.restaurant.id,
          orderId: result.order.id,
          kitchenStatus: result.order.kitchenStatus,
          action: 'updated',
          order,
          floors,
        },
      );
    }
    return result.order;
  }

  private emitOrderCreated(
    restaurantId: string,
    result: { id: string; accountId: string; kitchenStatus: string },
    source: 'guest' | 'authenticated',
    order: unknown,
    floors: unknown[],
  ) {
    const payload = {
      orderId: result.id,
      accountId: result.accountId,
      kitchenStatus: result.kitchenStatus,
      source,
      action: 'created',
      order,
      floors,
    };
    this.realtime?.emitToRestaurant(
      restaurantId,
      REALTIME_EVENTS.ORDER_CREATED,
      payload,
    );
    this.realtime?.emitToAccount(
      result.accountId,
      REALTIME_EVENTS.ORDER_CREATED,
      {
        restaurantId,
        orderId: result.id,
        kitchenStatus: result.kitchenStatus,
        action: 'created',
        order,
        floors,
      },
    );
  }

  private async getRealtimeOrder(
    restaurantId: string,
    orderId: string,
    fallback: unknown,
  ) {
    try {
      return await this.service.getOrderRealtimeSnapshot(restaurantId, orderId);
    } catch {
      return fallback;
    }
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

  private async getAccountFloorIds(restaurantId: string, accountId: string) {
    try {
      return await this.service.getAccountFloorIds(restaurantId, accountId);
    } catch {
      return [];
    }
  }
}
