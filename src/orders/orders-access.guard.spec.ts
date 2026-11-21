import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { EmployeeRole } from '../employees/entities/employee.entity.js';
import { OrderAction } from './dto/orders.dto.js';
import { OrdersAccessGuard } from './orders-access.guard.js';

const restaurant = { id: 'restaurant-id' };

class OrdersController {}

function updateContext(request: Record<string, unknown>) {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getClass: () => OrdersController,
    getHandler: () => ({ name: 'update' }),
  } as any;
}

function staffGuard(role: EmployeeRole) {
  return new OrdersAccessGuard(
    {
      verifyAsync: vi.fn().mockResolvedValue({
        sub: 'employee-id',
        type: 'staff',
        restaurantId: restaurant.id,
        tokenVersion: 1,
      }),
    } as any,
    {} as any,
    {} as any,
    {
      findOne: vi.fn().mockResolvedValue({
        id: 'employee-id',
        role,
        restaurant,
        isActive: true,
        deletedAt: null,
      }),
    } as any,
  );
}

describe('OrdersAccessGuard fulfillment permissions', () => {
  it.each([EmployeeRole.WAITER, EmployeeRole.KITCHEN])(
    'rejects FULFILL from %s staff',
    async (role) => {
      const request = {
        method: 'PATCH',
        headers: { authorization: 'Bearer token' },
        body: { action: OrderAction.FULFILL },
      };

      await expect(
        staffGuard(role).canActivate(updateContext(request)),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('rejects a Guest from fulfilling an order', async () => {
    const account = {
      id: 'account-id',
      restaurantId: restaurant.id,
    };
    const users = {
      manager: {
        getRepository: vi
          .fn()
          .mockReturnValueOnce({
            findOneBy: vi.fn().mockResolvedValue(account),
          })
          .mockReturnValueOnce({ findOneBy: vi.fn().mockResolvedValue({}) }),
      },
    };
    const guard = new OrdersAccessGuard(
      {
        verifyAsync: vi.fn().mockResolvedValue({
          type: 'GUEST',
          accountId: account.id,
          restaurantId: restaurant.id,
          serviceLocationId: 'location-id',
        }),
      } as any,
      users as any,
      {} as any,
      {} as any,
    );

    await expect(
      guard.canActivate(
        updateContext({
          method: 'PATCH',
          headers: { authorization: 'Bearer token' },
          body: { action: OrderAction.FULFILL },
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows the owner route to reach the restaurant-scoped service', async () => {
    const owner = { id: 'owner-id', isActive: true, isVerify: true };
    const request = {
      method: 'PATCH',
      headers: { authorization: 'Bearer token' },
      body: { action: OrderAction.FULFILL },
    };
    const guard = new OrdersAccessGuard(
      { verifyAsync: vi.fn().mockResolvedValue({ sub: owner.id }) } as any,
      { findOneBy: vi.fn().mockResolvedValue(owner) } as any,
      { findOneBy: vi.fn().mockResolvedValue(restaurant) } as any,
      {} as any,
    );

    await expect(guard.canActivate(updateContext(request))).resolves.toBe(true);
    expect(request).toMatchObject({ restaurant });
  });
});
