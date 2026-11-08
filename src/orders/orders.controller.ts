import {
  Body,
  Controller,
  ForbiddenException,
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
  CreateOrderDto,
  ListOrdersDto,
  UpdateOrderDto,
} from './dto/orders.dto.js';
import { OrdersService } from './orders.service.js';
@Controller('orders')
@UseGuards(OrdersAccessGuard)
export class OrdersController {
  constructor(private readonly service: OrdersService) {}
  @Post() create(@Req() r: any, @Body() dto: CreateOrderDto) {
    if (r.guest) {
      if (dto.accountId || dto.account)
        throw new ForbiddenException({
          code: 'GUEST_ACCOUNT_FORBIDDEN',
          message: 'La cuenta se obtiene desde la sesión.',
        });
      return this.service.createOrder(
        r.restaurant.id,
        null,
        { ...dto, accountId: r.guest.accountId },
        r.guest.serviceLocationId,
      );
    }
    return this.service.createOrder(r.restaurant.id, r.user.id, dto);
  }
  @Get() list(@Req() r: any, @Query() q: ListOrdersDto) {
    return this.service.listOrders(r.restaurant.id, q, r.guest?.accountId);
  }
  @Get(':id') get(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getOrder(r.restaurant.id, id, r.guest?.accountId);
  }
  @Patch(':id') update(
    @Req() r: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    return this.service.updateOrder(r.restaurant.id, id, dto);
  }
}
