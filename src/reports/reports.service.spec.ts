import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { Account } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import {
  Reservation,
  ReservationStatus,
} from '../reservations/entities/reservation.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { ServiceLocation } from '../service-locations/entities/service-location.entity.js';
import {
  Employee,
  EmployeeRole,
} from '../employees/entities/employee.entity.js';
import { AnalyticsReadService } from '../analytics/analytics-read.service.js';
import { ReportSection } from './dto/reports-query.dto.js';
import { ReportsService } from './reports.service.js';

type QueryResult = {
  rawMany?: unknown[];
  rawOne?: unknown;
  count?: number;
};

function createQueryBuilder(result: QueryResult) {
  const queryBuilder = {
    clone: vi.fn(),
    innerJoin: vi.fn(),
    leftJoin: vi.fn(),
    from: vi.fn(),
    select: vi.fn(),
    addSelect: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    groupBy: vi.fn(),
    addGroupBy: vi.fn(),
    orderBy: vi.fn(),
    addOrderBy: vi.fn(),
    limit: vi.fn(),
    skip: vi.fn(),
    take: vi.fn(),
    setParameters: vi.fn(),
    getRawMany: vi.fn().mockResolvedValue(result.rawMany ?? []),
    getRawOne: vi.fn().mockResolvedValue(result.rawOne ?? null),
    getCount: vi.fn().mockResolvedValue(result.count ?? 0),
  };

  queryBuilder.select.mockReturnValue(queryBuilder);
  queryBuilder.clone.mockReturnValue(queryBuilder);
  queryBuilder.innerJoin.mockReturnValue(queryBuilder);
  queryBuilder.leftJoin.mockReturnValue(queryBuilder);
  queryBuilder.from.mockReturnValue(queryBuilder);
  queryBuilder.addSelect.mockReturnValue(queryBuilder);
  queryBuilder.where.mockReturnValue(queryBuilder);
  queryBuilder.andWhere.mockReturnValue(queryBuilder);
  queryBuilder.groupBy.mockReturnValue(queryBuilder);
  queryBuilder.addGroupBy.mockReturnValue(queryBuilder);
  queryBuilder.orderBy.mockReturnValue(queryBuilder);
  queryBuilder.addOrderBy.mockReturnValue(queryBuilder);
  queryBuilder.limit.mockReturnValue(queryBuilder);
  queryBuilder.skip.mockReturnValue(queryBuilder);
  queryBuilder.take.mockReturnValue(queryBuilder);
  queryBuilder.setParameters.mockReturnValue(queryBuilder);

  return queryBuilder;
}

function createTeamReportsService(options?: {
  employees?: Array<{
    employeeId: string;
    firstName: string;
    lastName: string;
    role: EmployeeRole;
    isActive: boolean;
    ordersCreated: string | null;
    accountsOpened: string | null;
    accountsClosed: string | null;
  }>;
  total?: number;
}) {
  const employeeBuilder = createQueryBuilder({
    rawMany: options?.employees,
    count: options?.total ?? 0,
  });
  const metricBuilders = [
    createQueryBuilder({}),
    createQueryBuilder({}),
    createQueryBuilder({}),
  ];
  const metricBuilderReferences = [...metricBuilders];
  employeeBuilder.leftJoin.mockImplementation((queryFactory: unknown) => {
    const metricBuilder = metricBuilders.shift();

    if (typeof queryFactory === 'function' && metricBuilder) {
      queryFactory(metricBuilder);
    }

    return employeeBuilder;
  });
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
      if (entity === Employee) {
        return { createQueryBuilder: vi.fn(() => employeeBuilder) };
      }
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;
  const analytics = {
    resolveDateRange: vi.fn(() => ({
      from: '2026-11-01',
      to: '2026-11-30',
      toExclusive: '2026-12-01',
    })),
  } as unknown as AnalyticsReadService;

  return {
    service: new ReportsService(dataSource, analytics),
    employeeBuilder,
    metricBuilders: metricBuilderReferences,
  };
}

function createReservationsReportsService(options?: {
  summary?: {
    total: string;
    pending: string;
    confirmed: string;
    seated: string;
    cancelled: string;
    completed: string;
    noShow: string;
    averagePartySize: string | null;
  };
  evolution?: Array<{
    period: string;
    status: ReservationStatus;
    total: string;
  }>;
  periods?: string[];
}) {
  const summaryBuilder = createQueryBuilder({ rawOne: options?.summary });
  const evolutionBuilder = createQueryBuilder({ rawMany: options?.evolution });
  const builders = [summaryBuilder, evolutionBuilder];
  const reservationRepository = {
    createQueryBuilder: vi.fn(() => {
      const builder = builders.shift();

      if (!builder) {
        throw new Error('Consulta de reservas inesperada.');
      }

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
      if (entity === Reservation) return reservationRepository;
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;
  const analytics = {
    resolveDateRange: vi.fn(() => ({
      from: '2026-11-01',
      to: '2026-11-02',
      toExclusive: '2026-11-03',
    })),
    periods: vi.fn(() => options?.periods ?? ['2026-11-01', '2026-11-02']),
  } as unknown as AnalyticsReadService;

  return {
    service: new ReportsService(dataSource, analytics),
    summaryBuilder,
    evolutionBuilder,
    analytics,
  };
}

function createTablesReportsService(options?: {
  historicalTotal?: string;
  tableRows?: Array<{
    serviceLocationId: string;
    name: string;
    floorId: string | null;
    floorName: string | null;
    closedAccounts: string;
    total: string;
  }>;
}) {
  const historyBuilder = createQueryBuilder({
    rawMany: options?.tableRows,
    rawOne: {
      total: options?.historicalTotal ?? options?.tableRows?.[0]?.total ?? '0',
    },
  });
  const occupancySpy = vi.fn().mockResolvedValue({
    tables: { total: 3, occupied: 2, available: 1 },
    barSeats: { total: 4, occupied: 1, available: 3 },
  });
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
      if (entity === AccountLocation) {
        return { createQueryBuilder: vi.fn(() => historyBuilder) };
      }
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;
  const analytics = {
    resolveDateRange: vi.fn(() => ({
      from: '2026-11-01',
      to: '2026-11-30',
      toExclusive: '2026-12-01',
    })),
    getCurrentServiceOccupancy: occupancySpy,
  } as unknown as AnalyticsReadService;

  return {
    service: new ReportsService(dataSource, analytics),
    historyBuilder,
    occupancySpy,
  };
}

function createReportsService(options?: {
  consumption?: Array<{
    currencyCode: string;
    totalMinor: string;
    closedAccountsCount?: string;
    averageTicketMinor?: string;
  }>;
  incompleteClosedAccountsCount?: number;
  orderStatistics?: Record<string, string>;
  topProducts?: unknown[];
  reservationStatistics?: Array<{ status: ReservationStatus; count: string }>;
  orderEvolution?: Array<{ period: string; ordersCount: string }>;
  menuProducts?: Array<{
    productId: string;
    productName: string;
    quantity: string;
    ordersCount: string;
    attributedTotalMinor: string;
    currencyCode: string;
    total: string;
  }>;
  consumptionEvolution?: Array<{
    period: string;
    currencyCode: string;
    closedAccountsCount: string;
    totalMinor: string;
    averageTicketMinor: string;
  }>;
}) {
  const accountBuilders = [
    createQueryBuilder({
      rawMany: options?.consumption?.map((row) => ({
        ...row,
        closedAccountsCount: row.closedAccountsCount ?? '1',
        averageTicketMinor: row.averageTicketMinor ?? row.totalMinor,
      })),
      count: options?.incompleteClosedAccountsCount,
    }),
    createQueryBuilder({
      rawMany: options?.consumptionEvolution,
      count: options?.incompleteClosedAccountsCount,
    }),
    createQueryBuilder({
      count: options?.incompleteClosedAccountsCount,
    }),
  ];
  const accountBuilderReferences = [...accountBuilders];
  const orderBuilders = [
    createQueryBuilder({ rawOne: options?.orderStatistics }),
    createQueryBuilder({ rawMany: options?.orderEvolution }),
  ];
  const orderBuilderReferences = [...orderBuilders];
  const productBuilder = createQueryBuilder({
    rawMany: options?.topProducts ?? options?.menuProducts,
  });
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
    service: new ReportsService(
      dataSource,
      new AnalyticsReadService(dataSource),
    ),
    accountBuilders: accountBuilderReferences,
    orderBuilders: orderBuilderReferences,
    productBuilder,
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
    expect(result).not.toHaveProperty('section');
  });

  it('returns only the sales contract when the section is requested explicitly', async () => {
    const { service } = createReportsService({
      consumption: [
        {
          currencyCode: 'ARS',
          totalMinor: '25001',
          closedAccountsCount: '2',
          averageTicketMinor: '12500.500000000000',
        },
        {
          currencyCode: 'USD',
          totalMinor: '99',
          closedAccountsCount: '1',
          averageTicketMinor: '99.000000000000',
        },
      ],
      consumptionEvolution: [
        {
          period: '2026-11-01',
          currencyCode: 'ARS',
          closedAccountsCount: '2',
          totalMinor: '25001',
          averageTicketMinor: '12500.500000000000',
        },
      ],
    });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-01',
        groupBy: 'day',
        includeCurrent: true,
        sections: [ReportSection.SALES],
      }),
    ).resolves.toEqual({
      section: 'sales',
      from: '2026-11-01',
      to: '2026-11-01',
      groupBy: 'day',
      timezone: 'America/Argentina/Buenos_Aires',
      summary: {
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
      },
      evolution: [
        {
          period: '2026-11-01',
          closedAccounts: 2,
          byCurrency: [
            {
              currencyCode: 'ARS',
              totalMinor: '25001',
            },
          ],
        },
      ],
    });
  });

  it('returns historical order metrics and fills daily periods for the orders section', async () => {
    const { service, orderBuilders } = createReportsService({
      orderStatistics: {
        total: '7',
        dineIn: '2',
        takeaway: '3',
        delivery: '2',
        unconfirmed: '1',
        preparing: '4',
        ready: '2',
      },
      orderEvolution: [{ period: '2026-11-02', ordersCount: '7' }],
    });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-03',
        groupBy: 'day',
        sections: [ReportSection.ORDERS],
      }),
    ).resolves.toEqual({
      section: 'orders',
      from: '2026-11-01',
      to: '2026-11-03',
      groupBy: 'day',
      timezone: 'America/Argentina/Buenos_Aires',
      summary: {
        totalCreated: 7,
        byServiceType: {
          DINE_IN: 2,
          TAKEAWAY: 3,
          DELIVERY: 2,
        },
        byKitchenStatus: {
          UNCONFIRMED: 1,
          PREPARING: 4,
          READY: 2,
        },
      },
      evolution: [
        { period: '2026-11-01', ordersCreated: 0 },
        { period: '2026-11-02', ordersCreated: 7 },
        { period: '2026-11-03', ordersCreated: 0 },
      ],
    });

    expect(orderBuilders[0].where).toHaveBeenCalledWith(
      'order.restaurantId = :restaurantId',
      expect.objectContaining({ restaurantId: 'restaurant-1' }),
    );
    expect(orderBuilders[0].andWhere).not.toHaveBeenCalledWith(
      'account.status = :status',
      expect.anything(),
    );
    expect(orderBuilders[1].andWhere).toHaveBeenCalledWith(
      'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(orderBuilders[1].andWhere).toHaveBeenCalledWith(
      'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
    );
  });

  it('uses the requested weekly periods and rejects multiple sections without a combined contract', async () => {
    const { service } = createReportsService({
      orderStatistics: {
        total: '3',
        dineIn: '1',
        takeaway: '1',
        delivery: '1',
        unconfirmed: '0',
        preparing: '1',
        ready: '2',
      },
      orderEvolution: [
        { period: '2026-10-26', ordersCount: '1' },
        { period: '2026-11-09', ordersCount: '2' },
      ],
    });

    const result = await service.get('restaurant-1', {
      from: '2026-11-01',
      to: '2026-11-10',
      groupBy: 'week',
      sections: [ReportSection.ORDERS],
    });

    expect(result).toMatchObject({
      section: 'orders',
      evolution: [
        { period: '2026-10-26', ordersCreated: 1 },
        { period: '2026-11-02', ordersCreated: 0 },
        { period: '2026-11-09', ordersCreated: 2 },
      ],
    });

    const { service: monthlyService } = createReportsService({
      orderStatistics: {
        total: '2',
        dineIn: '2',
        takeaway: '0',
        delivery: '0',
        unconfirmed: '0',
        preparing: '0',
        ready: '2',
      },
      orderEvolution: [{ period: '2026-11-01', ordersCount: '2' }],
    });

    await expect(
      monthlyService.get('restaurant-1', {
        from: '2026-11-15',
        to: '2026-12-02',
        groupBy: 'month',
        sections: [ReportSection.ORDERS],
      }),
    ).resolves.toMatchObject({
      section: 'orders',
      evolution: [
        { period: '2026-11-01', ordersCreated: 2 },
        { period: '2026-12-01', ordersCreated: 0 },
      ],
    });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-01',
        sections: [ReportSection.SALES, ReportSection.ORDERS],
      }),
    ).rejects.toMatchObject({
      response: { code: 'REPORT_SECTION_COMBINATION_NOT_SUPPORTED' },
    });
  });

  it('returns paginated historical item snapshots for the menu section', async () => {
    const { service, productBuilder } = createReportsService({
      menuProducts: [
        {
          productId: 'product-1',
          productName: 'Pizza napolitana',
          quantity: '12',
          ordersCount: '8',
          attributedTotalMinor: '120000',
          currencyCode: 'ARS',
          total: '3',
        },
        {
          productId: 'product-2',
          productName: 'Pizza napolitana',
          quantity: '10',
          ordersCount: '7',
          attributedTotalMinor: '100',
          currencyCode: 'USD',
          total: '3',
        },
      ],
    });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-30',
        sections: [ReportSection.MENU],
        page: 2,
        limit: 2,
      }),
    ).resolves.toEqual({
      section: 'menu',
      from: '2026-11-01',
      to: '2026-11-30',
      timezone: 'America/Argentina/Buenos_Aires',
      products: {
        data: [
          {
            productId: 'product-1',
            productName: 'Pizza napolitana',
            quantity: 12,
            ordersCount: 8,
            attributedTotalMinor: '120000',
            currencyCode: 'ARS',
          },
          {
            productId: 'product-2',
            productName: 'Pizza napolitana',
            quantity: 10,
            ordersCount: 7,
            attributedTotalMinor: '100',
            currencyCode: 'USD',
          },
        ],
        meta: {
          page: 2,
          limit: 2,
          total: 3,
          totalPages: 2,
          hasNextPage: false,
          hasPreviousPage: true,
        },
      },
    });

    expect(productBuilder.innerJoin).toHaveBeenNthCalledWith(
      1,
      Order,
      'order',
      'order.id = item.orderId',
    );
    expect(productBuilder.innerJoin).toHaveBeenNthCalledWith(
      2,
      Account,
      'account',
      'account.id = item.accountId',
    );
    expect(productBuilder.andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'CLOSED' },
    );
    expect(productBuilder.andWhere).toHaveBeenCalledWith(
      'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(productBuilder.addSelect).toHaveBeenCalledWith(
      'COUNT(DISTINCT item.orderId)',
      'ordersCount',
    );
    expect(productBuilder.skip).toHaveBeenCalledWith(2);
    expect(productBuilder.take).toHaveBeenCalledWith(2);
  });

  it('returns an empty, paginated menu result when no closed-account items match', async () => {
    const { service } = createReportsService();

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-01',
        sections: [ReportSection.MENU],
      }),
    ).resolves.toMatchObject({
      section: 'menu',
      products: {
        data: [],
        meta: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPreviousPage: false,
        },
      },
    });
  });

  it('returns a current occupancy snapshot and paginated historical services by table', async () => {
    const { service, historyBuilder, occupancySpy } =
      createTablesReportsService({
        tableRows: [
          {
            serviceLocationId: 'table-1',
            name: 'Mesa principal',
            floorId: 'floor-1',
            floorName: 'Salón principal',
            closedAccounts: '12',
            total: '3',
          },
          {
            serviceLocationId: 'archived-table',
            name: 'Mesa archivada',
            floorId: 'archived-floor',
            floorName: 'Salón anterior',
            closedAccounts: '7',
            total: '3',
          },
        ],
      });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-30',
        sections: [ReportSection.TABLES],
        page: 2,
        limit: 2,
      }),
    ).resolves.toEqual({
      section: 'tables',
      from: '2026-11-01',
      to: '2026-11-30',
      timezone: 'America/Argentina/Buenos_Aires',
      current: {
        tables: { total: 3, occupied: 2, available: 1 },
        barSeats: { total: 4, occupied: 1, available: 3 },
      },
      servicesByTable: {
        data: [
          {
            serviceLocationId: 'table-1',
            name: 'Mesa principal',
            floor: { id: 'floor-1', name: 'Salón principal' },
            closedAccounts: 12,
          },
          {
            serviceLocationId: 'archived-table',
            name: 'Mesa archivada',
            floor: { id: 'archived-floor', name: 'Salón anterior' },
            closedAccounts: 7,
          },
        ],
        meta: {
          page: 2,
          limit: 2,
          total: 3,
          totalPages: 2,
          hasNextPage: false,
          hasPreviousPage: true,
        },
      },
      limitations: ['No se registra duración histórica de ocupación por mesa.'],
    });

    expect(occupancySpy).toHaveBeenCalledWith('restaurant-1');
    expect(historyBuilder.innerJoin).toHaveBeenNthCalledWith(
      1,
      Account,
      'account',
      'account.id = accountLocation.accountId',
    );
    expect(historyBuilder.innerJoin).toHaveBeenNthCalledWith(
      2,
      ServiceLocation,
      'serviceLocation',
      'serviceLocation.id = accountLocation.serviceLocationId',
    );
    expect(historyBuilder.leftJoin).toHaveBeenCalledWith(
      Floor,
      'floor',
      'floor.id = serviceLocation.floorId',
    );
    expect(historyBuilder.addSelect).toHaveBeenCalledWith(
      'COUNT(DISTINCT account.id)',
      'closedAccounts',
    );
    expect(historyBuilder.andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'CLOSED' },
    );
    expect(historyBuilder.andWhere).toHaveBeenCalledWith(
      'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(historyBuilder.andWhere).not.toHaveBeenCalledWith(
      'serviceLocation.deletedAt IS NULL',
    );
    expect(historyBuilder.skip).toHaveBeenCalledWith(2);
    expect(historyBuilder.take).toHaveBeenCalledWith(2);
  });

  it('returns an empty historical page without changing the current occupancy snapshot', async () => {
    const { service } = createTablesReportsService({ historicalTotal: '2' });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-30',
        sections: [ReportSection.TABLES],
        page: 3,
      }),
    ).resolves.toMatchObject({
      section: 'tables',
      current: {
        tables: { total: 3, occupied: 2, available: 1 },
        barSeats: { total: 4, occupied: 1, available: 3 },
      },
      servicesByTable: {
        data: [],
        meta: {
          page: 3,
          limit: 20,
          total: 2,
          totalPages: 1,
          hasNextPage: false,
          hasPreviousPage: true,
        },
      },
    });
  });

  it('returns paginated employee activity without attributing owner or guest operations', async () => {
    const { service, employeeBuilder, metricBuilders } =
      createTeamReportsService({
        total: 3,
        employees: [
          {
            employeeId: 'employee-1',
            firstName: 'María',
            lastName: 'Gómez',
            role: EmployeeRole.WAITER,
            isActive: true,
            ordersCreated: '42',
            accountsOpened: '18',
            accountsClosed: '16',
          },
          {
            employeeId: 'employee-2',
            firstName: 'Luis',
            lastName: 'Pérez',
            role: EmployeeRole.KITCHEN,
            isActive: false,
            ordersCreated: null,
            accountsOpened: null,
            accountsClosed: null,
          },
        ],
      });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-30',
        sections: [ReportSection.TEAM],
        page: 2,
        limit: 2,
      }),
    ).resolves.toEqual({
      section: 'team',
      from: '2026-11-01',
      to: '2026-11-30',
      timezone: 'America/Argentina/Buenos_Aires',
      employees: {
        data: [
          {
            employeeId: 'employee-1',
            name: 'María Gómez',
            role: EmployeeRole.WAITER,
            isActive: true,
            ordersCreated: 42,
            accountsOpened: 18,
            accountsClosed: 16,
          },
          {
            employeeId: 'employee-2',
            name: 'Luis Pérez',
            role: EmployeeRole.KITCHEN,
            isActive: false,
            ordersCreated: 0,
            accountsOpened: 0,
            accountsClosed: 0,
          },
        ],
        meta: {
          page: 2,
          limit: 2,
          total: 3,
          totalPages: 2,
          hasNextPage: false,
          hasPreviousPage: true,
        },
      },
      limitations: [
        'Las operaciones realizadas por el Owner o por clientes QR no se atribuyen a empleados.',
        'No existe historial completo de actividad de cocina.',
      ],
    });

    expect(employeeBuilder.where).toHaveBeenCalledWith(
      'employee.restaurantId = :restaurantId',
      expect.objectContaining({ restaurantId: 'restaurant-1' }),
    );
    expect(employeeBuilder.andWhere).not.toHaveBeenCalledWith(
      'employee.deletedAt IS NULL',
    );
    expect(employeeBuilder.skip).toHaveBeenCalledWith(2);
    expect(employeeBuilder.take).toHaveBeenCalledWith(2);
    expect(metricBuilders[0].select).toHaveBeenCalledWith(
      'order.createdBy',
      'employee_id',
    );
    expect(metricBuilders[0].andWhere).toHaveBeenCalledWith(
      'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(metricBuilders[1].select).toHaveBeenCalledWith(
      'account.openedBy',
      'employee_id',
    );
    expect(metricBuilders[1].andWhere).toHaveBeenCalledWith(
      'account.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(metricBuilders[2].select).toHaveBeenCalledWith(
      'account.closedBy',
      'employee_id',
    );
    expect(metricBuilders[2].andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'CLOSED' },
    );
    expect(metricBuilders[2].andWhere).toHaveBeenCalledWith(
      'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
    );
  });

  it('keeps correct employee pagination metadata for a page past the last result', async () => {
    const { service } = createTeamReportsService({ total: 2 });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-30',
        sections: [ReportSection.TEAM],
        page: 3,
      }),
    ).resolves.toMatchObject({
      section: 'team',
      employees: {
        data: [],
        meta: {
          page: 3,
          limit: 20,
          total: 2,
          totalPages: 1,
          hasNextPage: false,
          hasPreviousPage: true,
        },
      },
    });
  });

  it('returns reservation metrics, rates and complete daily status evolution', async () => {
    const { service, summaryBuilder, evolutionBuilder, analytics } =
      createReservationsReportsService({
        summary: {
          total: '85',
          pending: '4',
          confirmed: '12',
          seated: '3',
          cancelled: '8',
          completed: '52',
          noShow: '6',
          averagePartySize: '3.7000000000000000',
        },
        evolution: [
          {
            period: '2026-11-01',
            status: ReservationStatus.CONFIRMED,
            total: '1',
          },
          {
            period: '2026-11-01',
            status: ReservationStatus.CANCELLED,
            total: '1',
          },
          {
            period: '2026-11-01',
            status: ReservationStatus.COMPLETED,
            total: '3',
          },
          {
            period: '2026-11-02',
            status: ReservationStatus.NO_SHOW,
            total: '2',
          },
        ],
      });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-02',
        groupBy: 'day',
        sections: [ReportSection.RESERVATIONS],
      }),
    ).resolves.toEqual({
      section: 'reservations',
      from: '2026-11-01',
      to: '2026-11-02',
      groupBy: 'day',
      timezone: 'America/Argentina/Buenos_Aires',
      summary: {
        total: 85,
        byStatus: {
          PENDING: 4,
          CONFIRMED: 12,
          SEATED: 3,
          CANCELLED: 8,
          COMPLETED: 52,
          NO_SHOW: 6,
        },
        cancellationRate: 9.41,
        noShowRate: 7.06,
        averagePartySize: 3.7,
      },
      evolution: [
        {
          period: '2026-11-01',
          total: 5,
          byStatus: {
            PENDING: 0,
            CONFIRMED: 1,
            SEATED: 0,
            CANCELLED: 1,
            COMPLETED: 3,
            NO_SHOW: 0,
          },
        },
        {
          period: '2026-11-02',
          total: 2,
          byStatus: {
            PENDING: 0,
            CONFIRMED: 0,
            SEATED: 0,
            CANCELLED: 0,
            COMPLETED: 0,
            NO_SHOW: 2,
          },
        },
      ],
      limitations: [
        'El desglose refleja el estado actual de las reservas programadas en el período, no un historial de transiciones.',
        'Las tasas incluyen todas las reservas del período, incluso pendientes, confirmadas o futuras.',
      ],
    });

    expect(summaryBuilder.select).toHaveBeenCalledWith(
      'COUNT(DISTINCT reservation.id)',
      'total',
    );
    expect(summaryBuilder.andWhere).toHaveBeenCalledWith(
      'reservation.deletedAt IS NULL',
    );
    expect(summaryBuilder.andWhere).toHaveBeenCalledWith(
      'reservation.startAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(evolutionBuilder.innerJoin).not.toHaveBeenCalled();
    expect(evolutionBuilder.addSelect).toHaveBeenCalledWith(
      'COUNT(DISTINCT reservation.id)',
      'total',
    );
    expect(analytics.periods).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '2026-11-01',
        to: '2026-11-02',
        timezone: 'America/Argentina/Buenos_Aires',
      }),
      'day',
    );
  });

  it('returns zero rates and complete empty weekly periods for reservations', async () => {
    const { service, evolutionBuilder } = createReservationsReportsService({
      summary: {
        total: '0',
        pending: '0',
        confirmed: '0',
        seated: '0',
        cancelled: '0',
        completed: '0',
        noShow: '0',
        averagePartySize: null,
      },
      periods: ['2026-10-26', '2026-11-02'],
    });

    await expect(
      service.get('restaurant-1', {
        from: '2026-11-01',
        to: '2026-11-02',
        groupBy: 'week',
        sections: [ReportSection.RESERVATIONS],
      }),
    ).resolves.toMatchObject({
      section: 'reservations',
      groupBy: 'week',
      summary: {
        total: 0,
        cancellationRate: 0,
        noShowRate: 0,
        averagePartySize: 0,
      },
      evolution: [
        {
          period: '2026-10-26',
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
        {
          period: '2026-11-02',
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
      ],
    });

    expect(evolutionBuilder.select).toHaveBeenCalledWith(
      "to_char(date_trunc('week', timezone(:timezone, reservation.startAt)), 'YYYY-MM-DD')",
      'period',
    );
  });
});
