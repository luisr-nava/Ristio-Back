import { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import {
  RefreshTokenSession,
  RefreshTokenSubjectType,
} from '../auth/entities/refresh-token-session.entity.js';
import { Employee } from '../employees/entities/employee.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { GuestIdempotencyKey } from '../idempotency/entities/guest-idempotency-key.entity.js';
import { Category } from '../menu/entities/category.entity.js';
import { Product } from '../menu/entities/product.entity.js';
import { ProductDeletion } from '../menu/entities/product-deletion.entity.js';
import { Account } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { ReservationLocation } from '../reservations/entities/reservation-location.entity.js';
import { Reservation } from '../reservations/entities/reservation.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import { ServiceLocation } from '../service-locations/entities/service-location.entity.js';
import { TableGroupLocation } from '../table-groups/entities/table-group-location.entity.js';
import { TableGroup } from '../table-groups/entities/table-group.entity.js';
import { Restaurant } from './entities/restaurant.entity.js';
import { RESET_RESTAURANT_DATA_CONFIRMATION } from './dto/reset-restaurant-data.dto.js';
import { RestaurantsService } from './restaurants.service.js';

const ownerId = '11111111-1111-4111-8111-111111111111';
const restaurantId = '22222222-2222-4222-8222-222222222222';
const otherRestaurantId = '33333333-3333-4333-8333-333333333333';

const restaurantDataEntities = [
  GuestIdempotencyKey,
  ReservationLocation,
  Reservation,
  TableGroupLocation,
  TableGroup,
  OrderItem,
  Order,
  AccountLocation,
  Account,
  BarSeat,
  ServiceLocation,
  Employee,
  Floor,
  ProductDeletion,
  Product,
  Category,
];

type Row = Record<string, unknown>;

function createDataSource(failOn?: unknown) {
  let rows = new Map<unknown, Row[]>(
    restaurantDataEntities.map((entity) => [
      entity,
      [{ restaurantId }, { restaurantId: otherRestaurantId }],
    ]),
  );
  rows.set(Restaurant, [
    {
      id: restaurantId,
      ownerId,
      currencyCode: 'ARS',
      timezone: 'America/Argentina/Buenos_Aires',
    },
    {
      id: otherRestaurantId,
      ownerId: 'other-owner',
      currencyCode: 'USD',
      timezone: 'America/New_York',
    },
  ]);
  rows.set(RefreshTokenSession, [
    {
      restaurantId,
      subjectType: RefreshTokenSubjectType.OWNER,
      ownerId,
    },
    {
      restaurantId,
      subjectType: RefreshTokenSubjectType.STAFF,
      employeeId: 'staff-one',
    },
    {
      restaurantId: otherRestaurantId,
      subjectType: RefreshTokenSubjectType.STAFF,
      employeeId: 'staff-two',
    },
  ]);

  const removeRows = (
    entity: unknown,
    targetRestaurantId: string,
    subject?: unknown,
  ) => {
    if (entity === failOn) {
      throw new Error('Forced delete failure');
    }
    rows.set(
      entity,
      (rows.get(entity) ?? []).filter(
        (row) =>
          row.restaurantId !== targetRestaurantId ||
          (subject !== undefined && row.subjectType !== subject),
      ),
    );
  };

  const getRepository = (entity: unknown) => ({
    findOne: vi.fn(async ({ where }: { where: Row }) =>
      entity === Restaurant
        ? ((rows.get(Restaurant) ?? []).find(
            (row) => row.id === where.id && row.ownerId === where.ownerId,
          ) ?? null)
        : null,
    ),
    delete: vi.fn(async (criteria: Row) => {
      removeRows(entity, criteria.restaurantId as string);
    }),
    createQueryBuilder: vi.fn(() => {
      let targetRestaurantId: string | undefined;
      let subjectType: unknown;
      const query = {
        delete: () => query,
        where: (_condition: string, parameters?: Row) => {
          targetRestaurantId = parameters?.restaurantId as string | undefined;
          subjectType = parameters?.subjectType;
          return query;
        },
        andWhere: (_condition: string, parameters?: Row) => {
          targetRestaurantId ??= parameters?.restaurantId as string | undefined;
          subjectType ??= parameters?.subjectType;
          return query;
        },
        execute: async () => {
          removeRows(entity, targetRestaurantId!, subjectType);
        },
      };
      return query;
    }),
  });
  const manager = { getRepository };
  const dataSource = {
    transaction: async (
      work: (manager: typeof manager) => Promise<unknown>,
    ) => {
      const snapshot = new Map(
        [...rows.entries()].map(([entity, entityRows]) => [
          entity,
          entityRows.map((row) => ({ ...row })),
        ]),
      );
      try {
        return await work(manager);
      } catch (error) {
        rows = snapshot;
        throw error;
      }
    },
  } as unknown as DataSource;

  const cleanup = {
    deleteRestaurantData: vi.fn(
      async (_manager, targetRestaurantId: string) => {
        for (const entity of restaurantDataEntities) {
          removeRows(entity, targetRestaurantId);
        }
        removeRows(RefreshTokenSession, targetRestaurantId, 'STAFF');
        return { imagePublicIds: [] };
      },
    ),
  };

  return {
    dataSource,
    cleanup,
    getRows: (entity: unknown) => rows.get(entity) ?? [],
  };
}

function createService(dataSource: DataSource, cleanup: object) {
  const authService = {
    verifyDestructiveActionOtp: vi.fn().mockResolvedValue('otp-id'),
    consumeDestructiveActionOtp: vi.fn().mockResolvedValue(undefined),
  };

  return new RestaurantsService(
    {} as any,
    dataSource,
    authService as any,
    {} as any,
    {} as any,
    cleanup as any,
  );
}

describe('RestaurantsService resetDataForOwner', () => {
  it('removes only the owner restaurant data and preserves its configuration and owner session', async () => {
    const harness = createDataSource();
    const service = createService(harness.dataSource, harness.cleanup);

    await service.resetDataForOwner(ownerId, restaurantId, {
      confirmation: RESET_RESTAURANT_DATA_CONFIRMATION,
      otp: '123456',
    });

    for (const entity of restaurantDataEntities) {
      expect(harness.getRows(entity)).toEqual([
        { restaurantId: otherRestaurantId },
      ]);
    }
    expect(harness.getRows(Restaurant)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: restaurantId,
          currencyCode: 'ARS',
          timezone: 'America/Argentina/Buenos_Aires',
        }),
      ]),
    );
    expect(harness.getRows(RefreshTokenSession)).toEqual([
      {
        restaurantId,
        subjectType: RefreshTokenSubjectType.OWNER,
        ownerId,
      },
      {
        restaurantId: otherRestaurantId,
        subjectType: RefreshTokenSubjectType.STAFF,
        employeeId: 'staff-two',
      },
    ]);
  });

  it('rolls back all deletions when one deletion fails', async () => {
    const harness = createDataSource(Product);
    const service = createService(harness.dataSource, harness.cleanup);

    await expect(
      service.resetDataForOwner(ownerId, restaurantId, {
        confirmation: RESET_RESTAURANT_DATA_CONFIRMATION,
        otp: '123456',
      }),
    ).rejects.toThrow('Forced delete failure');

    for (const entity of restaurantDataEntities) {
      expect(harness.getRows(entity)).toHaveLength(2);
    }
    expect(harness.getRows(RefreshTokenSession)).toHaveLength(3);
  });
});
