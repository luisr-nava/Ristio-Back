import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { OrderAction, OrderFulfillmentStatus } from './dto/orders.dto.js';
import {
  Account,
  AccountServiceType,
  AccountStatus,
} from './entities/account.entity.js';
import { Order, OrderKitchenStatus } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import { OrdersService } from './orders.service.js';

const restaurantId = '11111111-1111-4111-8111-111111111111';
const otherRestaurantId = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
const accountId = '44444444-4444-4444-8444-444444444444';

function createFulfillmentService(
  serviceType: AccountServiceType,
  kitchenStatus = OrderKitchenStatus.READY,
) {
  const order = {
    id: orderId,
    restaurantId,
    accountId,
    kitchenStatus,
    fulfilledAt: null,
    notes: null,
  } as Order;
  const account = {
    id: accountId,
    restaurantId,
    serviceType,
    status: AccountStatus.OPEN,
  } as Account;
  const orderRepository = {
    findOne: vi.fn(async ({ where }: any) =>
      where.id === orderId && where.restaurantId === restaurantId
        ? order
        : null,
    ),
    save: vi.fn(async (value) => value),
  };
  const accountRepository = {
    findOneBy: vi.fn(async ({ id, restaurantId: requestedRestaurantId }) =>
      id === accountId && requestedRestaurantId === restaurantId
        ? account
        : null,
    ),
  };
  const orderItemRepository = { find: vi.fn().mockResolvedValue([]) };
  const getRepository = (entity: unknown) => {
    if (entity === Order) return orderRepository;
    if (entity === Account) return accountRepository;
    if (entity === OrderItem) return orderItemRepository;
    throw new Error('Unexpected repository');
  };
  const manager = { getRepository };
  const dataSource = {
    manager,
    transaction: async (work: (manager: typeof manager) => Promise<unknown>) =>
      work(manager),
  } as unknown as DataSource;

  return {
    service: new OrdersService(dataSource, {} as IdempotencyService),
    order,
    account,
    orderRepository,
    accountRepository,
  };
}

describe('OrdersService fulfillment', () => {
  it.each([AccountServiceType.TAKEAWAY, AccountServiceType.DELIVERY])(
    'records server fulfillment time for READY %s orders',
    async (serviceType) => {
      const { service, order, account, orderRepository } =
        createFulfillmentService(serviceType);

      const result = await service.updateOrder(restaurantId, orderId, {
        action: OrderAction.FULFILL,
      });

      expect(result.didChange).toBe(true);
      expect(result.order.fulfilledAt).toBeInstanceOf(Date);
      expect(order.kitchenStatus).toBe(OrderKitchenStatus.READY);
      expect(account.status).toBe(AccountStatus.OPEN);
      expect(orderRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: orderId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(orderRepository.save).toHaveBeenCalledOnce();
    },
  );

  it('returns the first fulfillment time without saving a retry', async () => {
    const { service, orderRepository } = createFulfillmentService(
      AccountServiceType.TAKEAWAY,
    );

    const first = await service.updateOrder(restaurantId, orderId, {
      action: OrderAction.FULFILL,
    });
    const retry = await service.updateOrder(restaurantId, orderId, {
      action: OrderAction.FULFILL,
    });

    expect(retry.didChange).toBe(false);
    expect(retry.order.fulfilledAt).toEqual(first.order.fulfilledAt);
    expect(orderRepository.save).toHaveBeenCalledOnce();
  });

  it('rejects DINE_IN orders and orders that are not ready', async () => {
    const dineIn = createFulfillmentService(AccountServiceType.DINE_IN);
    const unready = createFulfillmentService(
      AccountServiceType.DELIVERY,
      OrderKitchenStatus.PREPARING,
    );

    await expect(
      dineIn.service.updateOrder(restaurantId, orderId, {
        action: OrderAction.FULFILL,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      unready.service.updateOrder(restaurantId, orderId, {
        action: OrderAction.FULFILL,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not expose an order from another restaurant to fulfillment', async () => {
    const { service, accountRepository } = createFulfillmentService(
      AccountServiceType.TAKEAWAY,
    );

    await expect(
      service.updateOrder(otherRestaurantId, orderId, {
        action: OrderAction.FULFILL,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(accountRepository.findOneBy).not.toHaveBeenCalled();
  });
});

describe('OrdersService fulfillment filters', () => {
  it.each([
    [OrderFulfillmentStatus.PENDING, 'order.fulfilledAt IS NULL'],
    [OrderFulfillmentStatus.FULFILLED, 'order.fulfilledAt IS NOT NULL'],
  ])(
    '%s filters pickup and delivery orders before pagination',
    async (status, condition) => {
      const builder = {
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        addOrderBy: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        take: vi.fn().mockReturnThis(),
        getManyAndCount: vi.fn().mockResolvedValue([[], 3]),
      };
      const dataSource = {
        getRepository: vi.fn(() => ({ createQueryBuilder: () => builder })),
      } as unknown as DataSource;
      const service = new OrdersService(dataSource, {} as IdempotencyService);

      const result = await service.listOrders(restaurantId, {
        fulfillmentStatus: status,
        page: 2,
        limit: 1,
      });

      expect(builder.andWhere).toHaveBeenCalledWith(
        'account.serviceType IN (:...fulfillmentServiceTypes)',
        {
          fulfillmentServiceTypes: [
            AccountServiceType.TAKEAWAY,
            AccountServiceType.DELIVERY,
          ],
        },
      );
      expect(builder.andWhere).toHaveBeenCalledWith(condition);
      expect(builder.skip).toHaveBeenCalledWith(1);
      expect(result.meta.total).toBe(3);
    },
  );
});
