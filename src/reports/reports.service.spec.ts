import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { Account } from '../orders/entities/account.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import {
  Reservation,
  ReservationStatus,
} from '../reservations/entities/reservation.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { ReportsService } from './reports.service.js';

type QueryResult = {
  rawMany?: unknown[];
  rawOne?: unknown;
  count?: number;
};

function createQueryBuilder(result: QueryResult) {
  const queryBuilder = {
    innerJoin: vi.fn(),
    select: vi.fn(),
    addSelect: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    groupBy: vi.fn(),
    addGroupBy: vi.fn(),
    orderBy: vi.fn(),
    addOrderBy: vi.fn(),
    limit: vi.fn(),
    setParameters: vi.fn(),
    getRawMany: vi.fn().mockResolvedValue(result.rawMany ?? []),
    getRawOne: vi.fn().mockResolvedValue(result.rawOne ?? null),
    getCount: vi.fn().mockResolvedValue(result.count ?? 0),
  };

  queryBuilder.select.mockReturnValue(queryBuilder);
  queryBuilder.innerJoin.mockReturnValue(queryBuilder);
  queryBuilder.addSelect.mockReturnValue(queryBuilder);
  queryBuilder.where.mockReturnValue(queryBuilder);
  queryBuilder.andWhere.mockReturnValue(queryBuilder);
  queryBuilder.groupBy.mockReturnValue(queryBuilder);
  queryBuilder.addGroupBy.mockReturnValue(queryBuilder);
  queryBuilder.orderBy.mockReturnValue(queryBuilder);
  queryBuilder.addOrderBy.mockReturnValue(queryBuilder);
  queryBuilder.limit.mockReturnValue(queryBuilder);
  queryBuilder.setParameters.mockReturnValue(queryBuilder);

  return queryBuilder;
}

function createReportsService(options?: {
  consumption?: Array<{ currencyCode: string; totalMinor: string }>;
  incompleteClosedAccountsCount?: number;
  orderStatistics?: Record<string, string>;
  topProducts?: unknown[];
  reservationStatistics?: Array<{ status: ReservationStatus; count: string }>;
  orderEvolution?: Array<{ period: string; ordersCount: string }>;
  consumptionEvolution?: Array<{
    period: string;
    currencyCode: string;
    totalMinor: string;
  }>;
}) {
  const accountBuilders = [
    createQueryBuilder({
      rawMany: options?.consumption,
      count: options?.incompleteClosedAccountsCount,
    }),
    createQueryBuilder({
      count: options?.incompleteClosedAccountsCount,
    }),
    createQueryBuilder({
      rawMany: options?.consumptionEvolution,
      count: options?.incompleteClosedAccountsCount,
    }),
  ];
  const accountBuilderReferences = [...accountBuilders];
  const orderBuilders = [
    createQueryBuilder({ rawOne: options?.orderStatistics }),
    createQueryBuilder({ rawMany: options?.orderEvolution }),
  ];
  const orderBuilderReferences = [...orderBuilders];
  const productBuilder = createQueryBuilder({ rawMany: options?.topProducts });
  const reservationBuilder = createQueryBuilder({
    rawMany: options?.reservationStatistics,
  });
  const accountRepository = {
    createQueryBuilder: vi.fn(() => {
      const builder = accountBuilders.shift();
      if (!builder) throw new Error('Consulta de cuenta inesperada.');
      return builder;
    }),
  };
  const orderRepository = {
    createQueryBuilder: vi.fn(() => {
      const builder = orderBuilders.shift();
      if (!builder) throw new Error('Consulta de pedido inesperada.');
      return builder;
    }),
  };
  const dataSource = {
    getRepository: (entity: unknown) => {
      if (entity === Restaurant) {
        return {
          findOneBy: vi.fn().mockResolvedValue({
            id: 'restaurant-1',
            timezone: 'America/Argentina/Buenos_Aires',
          }),
        };
      }
      if (entity === Account) return accountRepository;
      if (entity === Order) return orderRepository;
      if (entity === OrderItem) {
        return { createQueryBuilder: vi.fn(() => productBuilder) };
      }
      if (entity === Reservation) {
        return { createQueryBuilder: vi.fn(() => reservationBuilder) };
      }
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;

  return {
    service: new ReportsService(dataSource),
    accountBuilders: accountBuilderReferences,
    orderBuilders: orderBuilderReferences,
    reservationBuilder,
  };
}

describe('ReportsService', () => {
  it('includes every reservation status and counts each reservation distinctly', async () => {
    const { service, reservationBuilder } = createReportsService({
      reservationStatistics: [
        { status: ReservationStatus.PENDING, count: '2' },
        { status: ReservationStatus.CONFIRMED, count: '3' },
        { status: ReservationStatus.SEATED, count: '4' },
        { status: ReservationStatus.CANCELLED, count: '5' },
        { status: ReservationStatus.COMPLETED, count: '6' },
        { status: ReservationStatus.NO_SHOW, count: '7' },
      ],
    });

    const result = await service.get('restaurant-1', {
      from: '2026-11-01',
      to: '2026-11-01',
    });

    expect(reservationBuilder.addSelect).toHaveBeenCalledWith(
      'COUNT(DISTINCT reservation.id)',
      'count',
    );
    expect(result.reservations).toEqual({
      total: 27,
      byStatus: {
        PENDING: 2,
        CONFIRMED: 3,
        SEATED: 4,
        CANCELLED: 5,
        COMPLETED: 6,
        NO_SHOW: 7,
      },
    });
    expect(reservationBuilder.andWhere).toHaveBeenCalledWith(
      'reservation.deletedAt IS NULL',
    );
  });

  it('uses closed accounts, final totals and separate currencies for consumption', async () => {
    const { service, accountBuilders } = createReportsService({
      consumption: [
        { currencyCode: 'ARS', totalMinor: '12500' },
        { currencyCode: 'USD', totalMinor: '40' },
      ],
      incompleteClosedAccountsCount: 1,
    });

    const result = await service.get('restaurant-1', {
      from: '2026-11-01',
      to: '2026-11-01',
    });

    expect(result.consumption).toEqual({
      byCurrency: [
        { currencyCode: 'ARS', totalMinor: '12500' },
        { currencyCode: 'USD', totalMinor: '40' },
      ],
      incompleteClosedAccountsCount: 1,
    });
    expect(accountBuilders[0].andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'CLOSED' },
    );
    expect(accountBuilders[0].andWhere).toHaveBeenCalledWith(
      'account.finalTotalMinor IS NOT NULL',
    );
    expect(accountBuilders[0].andWhere).toHaveBeenCalledWith(
      'account.finalCurrencyCode IS NOT NULL',
    );
  });

  it('applies the restaurant timezone to explicit ranges and fills empty periods', async () => {
    const { service, orderBuilders } = createReportsService();

    const result = await service.get('restaurant-1', {
      from: '2026-11-01',
      to: '2026-11-03',
      groupBy: 'day',
    });

    expect(result.period).toEqual({
      from: '2026-11-01',
      to: '2026-11-03',
      timezone: 'America/Argentina/Buenos_Aires',
      groupBy: 'day',
    });
    expect(orderBuilders[0].andWhere).toHaveBeenCalledWith(
      'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(orderBuilders[0].andWhere).toHaveBeenCalledWith(
      'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
    );
    expect(result.evolution).toEqual([
      {
        period: '2026-11-01',
        ordersCount: 0,
        consumptionByCurrency: [],
      },
      {
        period: '2026-11-02',
        ordersCount: 0,
        consumptionByCurrency: [],
      },
      {
        period: '2026-11-03',
        ordersCount: 0,
        consumptionByCurrency: [],
      },
    ]);
    expect(result).toMatchObject({
      consumption: {
        byCurrency: [],
        incompleteClosedAccountsCount: 0,
      },
      orders: {
        total: 0,
        byServiceType: {
          DINE_IN: 0,
          TAKEAWAY: 0,
          DELIVERY: 0,
        },
      },
      topProducts: [],
      reservations: {
        total: 0,
        byStatus: {
          PENDING: 0,
          CONFIRMED: 0,
          SEATED: 0,
          CANCELLED: 0,
          COMPLETED: 0,
          NO_SHOW: 0,
        },
      },
    });
  });
});
