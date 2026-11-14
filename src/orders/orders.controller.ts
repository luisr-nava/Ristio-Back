import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';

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
      return this.service.createGuestOrder(
        r.restaurant.id,
        r.guest.accountId,
        dto,
        r.guest.serviceLocationId,
        idempotencyKey,
      ).then((result) => {
        this.emitOrderCreated(r.restaurant.id, result, 'guest');
        return result;
      });
    }
    return this.service
      .createOrder(r.restaurant.id, r.user!.id, dto)
      .then((result) => {
        this.emitOrderCreated(r.restaurant.id, result, 'authenticated');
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
    const payload = {
      orderId: result.id,
      accountId: result.accountId,
      kitchenStatus: result.kitchenStatus,
    };
    this.realtime?.emitToRestaurant(r.restaurant.id, REALTIME_EVENTS.ORDER_UPDATED, payload);
    this.realtime?.emitToAccount(result.accountId, REALTIME_EVENTS.ORDER_UPDATED, {
      restaurantId: r.restaurant.id,
      orderId: result.id,
      kitchenStatus: result.kitchenStatus,
    });
    return result;
  }

  private emitOrderCreated(
    restaurantId: string,
    result: { id: string; accountId: string; kitchenStatus: string },
    source: 'guest' | 'authenticated',
  ) {
    const payload = {
      orderId: result.id,
      accountId: result.accountId,
      kitchenStatus: result.kitchenStatus,
      source,
    };
    this.realtime?.emitToRestaurant(restaurantId, REALTIME_EVENTS.ORDER_CREATED, payload);
    this.realtime?.emitToAccount(result.accountId, REALTIME_EVENTS.ORDER_CREATED, {
      restaurantId,
      orderId: result.id,
      kitchenStatus: result.kitchenStatus,
    });
  }
}
