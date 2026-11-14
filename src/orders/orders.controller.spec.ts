import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CreateOrderDto } from './dto/orders.dto.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

const key = '6fd1a5b9-46e0-4a2b-bf19-60f87dcb73da';

const dto: CreateOrderDto = {
  items: [
    {
      productId: '11111111-1111-4111-8111-111111111111',
      quantity: 1,
    },
  ],
};

describe('OrdersController', () => {
  it('requires and forwards the idempotency key only for guest orders', async () => {
    const service = {
      createGuestOrder: vi.fn().mockResolvedValue({ id: 'order-id' }),
      createOrder: vi.fn(),
    } as unknown as OrdersService;
    const controller = new OrdersController(service);
    const request = {
      guest: {
        accountId: 'account-id',
        restaurantId: 'restaurant-id',
        serviceLocationId: 'table-id',
      },
      restaurant: { id: 'restaurant-id' },
    };

    await expect(controller.create(request, dto, key)).resolves.toEqual({
      id: 'order-id',
    });

    expect(service.createGuestOrder).toHaveBeenCalledWith(
      'restaurant-id',
      'account-id',
      dto,
      'table-id',
      key,
    );
    expect(service.createOrder).not.toHaveBeenCalled();
  });

  it('keeps owner and staff order creation unchanged', async () => {
    const service = {
      createGuestOrder: vi.fn(),
      createOrder: vi.fn().mockResolvedValue({ id: 'order-id' }),
    } as unknown as OrdersService;
    const controller = new OrdersController(service);
    const request = {
      restaurant: { id: 'restaurant-id' },
      user: { id: 'user-id' },
    };

    await controller.create(request, dto, key);

    expect(service.createOrder).toHaveBeenCalledWith(
      'restaurant-id',
      'user-id',
      dto,
    );
    expect(service.createGuestOrder).not.toHaveBeenCalled();
  });

  it('does not accept an account supplied by a guest', () => {
    const controller = new OrdersController({} as OrdersService);

    expect(() =>
      controller.create(
        {
          guest: {
            accountId: 'account-id',
            restaurantId: 'restaurant-id',
            serviceLocationId: 'table-id',
          },
          restaurant: { id: 'restaurant-id' },
        },
        {
          accountId: 'another-account-id',
          items: dto.items,
        },
        key,
      ),
    ).toThrow(ForbiddenException);
  });
});
