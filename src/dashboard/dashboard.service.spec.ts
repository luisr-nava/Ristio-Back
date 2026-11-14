import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { AnalyticsReadService } from '../analytics/analytics-read.service.js';
import { Account } from '../orders/entities/account.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import {
  Reservation,
  ReservationStatus,
} from '../reservations/entities/reservation.entity.js';
import { ReservationLocation } from '../reservations/entities/reservation-location.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { DashboardService } from './dashboard.service.js';

type QueryResult = {
  rawMany?: unknown[];
  count?: number;
  many?: unknown[];
};

function createQueryBuilder(result: QueryResult) {
  const queryBuilder = {
    innerJoin: vi.fn(),
    leftJoinAndSelect: vi.fn(),
    select: vi.fn(),
    addSelect: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    groupBy: vi.fn(),
    addGroupBy: vi.fn(),
    orderBy: vi.fn(),
    addOrderBy: vi.fn(),
    limit: vi.fn(),
    take: vi.fn(),
    getRawMany: vi.fn().mockResolvedValue(result.rawMany ?? []),
    getCount: vi.fn().mockResolvedValue(result.count ?? 0),
    getMany: vi.fn().mockResolvedValue(result.many ?? []),
  };

  queryBuilder.innerJoin.mockReturnValue(queryBuilder);
  queryBuilder.leftJoinAndSelect.mockReturnValue(queryBuilder);
  queryBuilder.select.mockReturnValue(queryBuilder);
  queryBuilder.addSelect.mockReturnValue(queryBuilder);
  queryBuilder.where.mockReturnValue(queryBuilder);
  queryBuilder.andWhere.mockReturnValue(queryBuilder);
  queryBuilder.groupBy.mockReturnValue(queryBuilder);
  queryBuilder.addGroupBy.mockReturnValue(queryBuilder);
  queryBuilder.orderBy.mockReturnValue(queryBuilder);
  queryBuilder.addOrderBy.mockReturnValue(queryBuilder);
  queryBuilder.limit.mockReturnValue(queryBuilder);
  queryBuilder.take.mockReturnValue(queryBuilder);

  return queryBuilder;
}

function createDashboardService(options?: {
  restaurant?: { id: string; timezone: string } | null;
  createdOrders?: number;
  activeKitchen?: Array<{ status: string; count: string }>;
  reservationRows?: Array<{ status: ReservationStatus; count: string }>;
  upcoming?: unknown[];
  assignments?: unknown[];
  topProducts?: Array<{
    productId: string;
    productName: string;
    quantity: string;
  }>;
}) {
  const createdOrdersBuilder = createQueryBuilder({
    count: options?.createdOrders,
  });
  const activeKitchenBuilder = createQueryBuilder({
    rawMany: options?.activeKitchen,
  });
  const reservationStatisticsBuilder = createQueryBuilder({
    rawMany: options?.reservationRows,
  });
  const upcomingBuilder = createQueryBuilder({ many: options?.upcoming });
  const topProductsBuilder = createQueryBuilder({
    rawMany: options?.topProducts,
  });
  const orderBuilders = [createdOrdersBuilder, activeKitchenBuilder];
  const reservationBuilders = [reservationStatisticsBuilder, upcomingBuilder];
  const orderRepository = {
    createQueryBuilder: vi.fn(() => {
      const builder = orderBuilders.shift();
      if (!builder) throw new Error('Consulta de pedidos inesperada.');
      return builder;
    }),
  };
  const reservationRepository = {
    createQueryBuilder: vi.fn(() => {
      const builder = reservationBuilders.shift();
      if (!builder) throw new Error('Consulta de reservas inesperada.');
      return builder;
    }),
  };
  const reservationLocationRepository = {
    find: vi.fn().mockResolvedValue(options?.assignments ?? []),
  };
  const dataSource = {
    getRepository: (entity: unknown) => {
      if (entity === Restaurant) {
        return {
          findOneBy: vi.fn().mockResolvedValue(
            options?.restaurant ?? {
              id: 'restaurant-1',
              timezone: 'America/Argentina/Buenos_Aires',
            },
          ),
        };
      }
      if (entity === Order) return orderRepository;
      if (entity === Reservation) return reservationRepository;
      if (entity === ReservationLocation) return reservationLocationRepository;
      if (entity === OrderItem) {
        return { createQueryBuilder: vi.fn(() => topProductsBuilder) };
      }
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;
  const analyticsSpies = {
    resolveDateRange: vi.fn(
      (from: string | undefined, to: string | undefined) => {
        const date = to ?? from ?? '2026-11-11';
        return { from: date, to: date, toExclusive: '2026-11-12' };
      },
    ),
    resolveRollingDateRange: vi.fn(() => ({
      from: '2026-11-05',
      to: '2026-11-11',
      toExclusive: '2026-11-12',
    })),
    getClosedAccountSummary: vi.fn().mockResolvedValue({
      closedAccountsCount: 3,
      incompleteClosedAccountsCount: 0,
      byCurrency: [
        {
          currencyCode: 'ARS',
          closedAccountsCount: 2,
          totalMinor: '25001',
          averageTicketMinor: '12500.500000000000',
        },
        {
          currencyCode: 'USD',
          closedAccountsCount: 1,
          totalMinor: '99',
          averageTicketMinor: '99.000000000000',
        },
      ],
    }),
    getClosedAccountEvolution: vi.fn().mockResolvedValue([
      {
        period: '2026-11-05',
        closedAccountsCount: 0,
        byCurrency: [
          { currencyCode: 'ARS', totalMinor: '0', averageTicketMinor: null },
        ],
      },
      {
        period: '2026-11-11',
        closedAccountsCount: 3,
        byCurrency: [
          {
            currencyCode: 'ARS',
            totalMinor: '25001',
            averageTicketMinor: '12500.500000000000',
          },
        ],
      },
    ]),
    getCurrentServiceOccupancy: vi.fn().mockResolvedValue({
      tables: options?.activeKitchen
        ? { total: 2, occupied: 1, available: 1 }
        : { total: 0, occupied: 0, available: 0 },
      barSeats: options?.activeKitchen
        ? { total: 2, occupied: 1, available: 1 }
        : { total: 0, occupied: 0, available: 0 },
    }),
  };
  const analyticsReadService =
    analyticsSpies as unknown as AnalyticsReadService;

  return {
    service: new DashboardService(dataSource, analyticsReadService),
    analyticsSpies,
    createdOrdersBuilder,
    activeKitchenBuilder,
    reservationStatisticsBuilder,
    upcomingBuilder,
    topProductsBuilder,
    reservationLocationRepository,
  };
}

describe('DashboardService', () => {
  it('returns isolated, aggregated metrics for a selected local date', async () => {
    const {
      service,
      analyticsSpies,
      activeKitchenBuilder,
      reservationStatisticsBuilder,
      topProductsBuilder,
    } = createDashboardService({
      createdOrders: 4,
      activeKitchen: [
        { status: 'UNCONFIRMED', count: '2' },
        { status: 'READY', count: '1' },
      ],
      reservationRows: [
        { status: ReservationStatus.PENDING, count: '1' },
        { status: ReservationStatus.CONFIRMED, count: '2' },
        { status: ReservationStatus.SEATED, count: '3' },
        { status: ReservationStatus.CANCELLED, count: '4' },
        { status: ReservationStatus.COMPLETED, count: '5' },
        { status: ReservationStatus.NO_SHOW, count: '6' },
      ],
      upcoming: [
        {
          id: 'reservation-1',
          customerName: 'Ana',
          partySize: 4,
          startAt: new Date('2026-11-12T00:00:00.000Z'),
          status: ReservationStatus.CONFIRMED,
          serviceLocation: { id: 'table-1', name: 'Mesa 1' },
        },
      ],
      assignments: [
        {
          reservationId: 'reservation-1',
          serviceLocation: { id: 'table-1', name: 'Mesa 1' },
        },
        {
          reservationId: 'reservation-1',
          serviceLocation: { id: 'table-2', name: 'Mesa 2' },
        },
      ],
      topProducts: [
        {
          productId: 'product-1',
          productName: 'Producto archivado',
          quantity: '7',
        },
      ],
    });

    const result = await service.get('restaurant-1', { date: '2026-11-11' });

    expect(result.date).toBe('2026-11-11');
    expect(result.timezone).toBe('America/Argentina/Buenos_Aires');
    expect(result.sales).toEqual({
      closedAccounts: 3,
      byCurrency: [
        {
          currencyCode: 'ARS',
          totalMinor: '25001',
          averageTicketMinor: '12500.500000000000',
        },
        {
          currencyCode: 'USD',
          totalMinor: '99',
          averageTicketMinor: '99.000000000000',
        },
      ],
    });
    expect(result.orders).toEqual({
      created: 4,
      activeKitchen: { unconfirmed: 2, preparing: 0, ready: 1 },
    });
    expect(result.floor).toEqual({
      tables: { total: 2, occupied: 1, available: 1 },
      barSeats: { total: 2, occupied: 1, available: 1 },
    });
    expect(result.reservations).toMatchObject({
      total: 21,
      byStatus: {
        PENDING: 1,
        CONFIRMED: 2,
        SEATED: 3,
        CANCELLED: 4,
        COMPLETED: 5,
        NO_SHOW: 6,
      },
      upcoming: [
        {
          id: 'reservation-1',
          customerName: 'Ana',
          partySize: 4,
          status: ReservationStatus.CONFIRMED,
          tables: [
            { id: 'table-1', name: 'Mesa 1' },
            { id: 'table-2', name: 'Mesa 2' },
          ],
        },
      ],
    });
    expect(result.topProducts).toEqual([
      {
        productId: 'product-1',
        productName: 'Producto archivado',
        quantity: 7,
      },
    ]);
    expect(result.salesEvolution).toHaveLength(2);
    expect(analyticsSpies.getClosedAccountSummary).toHaveBeenCalledWith({
      restaurantId: 'restaurant-1',
      from: '2026-11-11',
      to: '2026-11-11',
      toExclusive: '2026-11-12',
      timezone: 'America/Argentina/Buenos_Aires',
    });
    expect(analyticsSpies.resolveRollingDateRange).toHaveBeenCalledWith(
      '2026-11-11',
      7,
      'America/Argentina/Buenos_Aires',
    );
    expect(analyticsSpies.getClosedAccountEvolution).toHaveBeenCalledWith(
      {
        restaurantId: 'restaurant-1',
        from: '2026-11-05',
        to: '2026-11-11',
        toExclusive: '2026-11-12',
        timezone: 'America/Argentina/Buenos_Aires',
      },
      'day',
    );
    expect(activeKitchenBuilder.andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'OPEN' },
    );
    expect(analyticsSpies.getCurrentServiceOccupancy).toHaveBeenCalledWith(
      'restaurant-1',
    );
    expect(reservationStatisticsBuilder.addSelect).toHaveBeenCalledWith(
      'COUNT(DISTINCT reservation.id)',
      'count',
    );
    expect(reservationStatisticsBuilder.andWhere).toHaveBeenCalledWith(
      'reservation.deletedAt IS NULL',
    );
    expect(topProductsBuilder.innerJoin).toHaveBeenNthCalledWith(
      1,
      Order,
      'order',
      'order.id = item.orderId',
    );
    expect(topProductsBuilder.innerJoin).toHaveBeenNthCalledWith(
      2,
      Account,
      'account',
      'account.id = order.accountId',
    );
  });

  it('uses the restaurant-local current date when date is omitted and returns empty metrics', async () => {
    const { service, analyticsSpies } = createDashboardService();

    const result = await service.get('restaurant-1', {});

    expect(result.date).toBe('2026-11-11');
    expect(result.orders).toEqual({
      created: 0,
      activeKitchen: { unconfirmed: 0, preparing: 0, ready: 0 },
    });
    expect(result.floor).toEqual({
      tables: { total: 0, occupied: 0, available: 0 },
      barSeats: { total: 0, occupied: 0, available: 0 },
    });
    expect(result.reservations).toEqual({
      total: 0,
      byStatus: {
        PENDING: 0,
        CONFIRMED: 0,
        SEATED: 0,
        CANCELLED: 0,
        COMPLETED: 0,
        NO_SHOW: 0,
      },
      upcoming: [],
    });
    expect(analyticsSpies.resolveDateRange).toHaveBeenCalledWith(
      undefined,
      undefined,
      'America/Argentina/Buenos_Aires',
    );
  });
});
