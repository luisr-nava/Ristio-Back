import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { Account } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import { ServiceLocation } from '../service-locations/entities/service-location.entity.js';
import { AnalyticsReadService } from './analytics-read.service.js';

type QueryResult = {
  rawMany?: unknown[];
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
    getRawMany: vi.fn().mockResolvedValue(result.rawMany ?? []),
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

  return queryBuilder;
}

function createCurrentOccupancyService(options?: {
  tableRows?: Array<{ id: string }>;
  seatRows?: Array<{ id: string }>;
  occupancyRows?: Array<{
    serviceLocationId: string | null;
    barSeatId: string | null;
  }>;
}) {
  const tableBuilder = createQueryBuilder({ rawMany: options?.tableRows });
  const seatBuilder = createQueryBuilder({ rawMany: options?.seatRows });
  const occupancyBuilder = createQueryBuilder({
    rawMany: options?.occupancyRows,
  });
  const dataSource = {
    getRepository: (entity: unknown) => {
      if (entity === ServiceLocation) {
        return { createQueryBuilder: vi.fn(() => tableBuilder) };
      }
      if (entity === BarSeat) {
        return { createQueryBuilder: vi.fn(() => seatBuilder) };
      }
      if (entity === AccountLocation) {
        return { createQueryBuilder: vi.fn(() => occupancyBuilder) };
      }
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;

  return {
    service: new AnalyticsReadService(dataSource),
    tableBuilder,
    seatBuilder,
    occupancyBuilder,
  };
}

function createAnalyticsReadService(options?: {
  summaryRows?: Array<{
    currencyCode: string;
    closedAccountsCount: string;
    totalMinor: string;
    averageTicketMinor: string;
  }>;
  incompleteClosedAccountsCount?: number;
  evolutionRows?: Array<{
    period: string;
    currencyCode: string;
    closedAccountsCount: string;
    totalMinor: string;
    averageTicketMinor: string;
  }>;
}) {
  const summaryBuilder = createQueryBuilder({ rawMany: options?.summaryRows });
  const incompleteBuilder = createQueryBuilder({
    count: options?.incompleteClosedAccountsCount,
  });
  const evolutionBuilder = createQueryBuilder({
    rawMany: options?.evolutionRows,
  });
  const builders =
    options?.evolutionRows && !options.summaryRows
      ? [evolutionBuilder, summaryBuilder, incompleteBuilder]
      : [summaryBuilder, incompleteBuilder, evolutionBuilder];
  const repository = {
    createQueryBuilder: vi.fn(() => {
      const builder = builders.shift();

      if (!builder) {
        throw new Error('Consulta de cuentas inesperada.');
      }

      return builder;
    }),
  };
  const dataSource = {
    getRepository: (entity: unknown) => {
      if (entity === Account) return repository;
      throw new Error('Entidad no esperada.');
    },
  } as unknown as DataSource;

  return {
    service: new AnalyticsReadService(dataSource),
    summaryBuilder,
    incompleteBuilder,
    evolutionBuilder,
  };
}

describe('AnalyticsReadService', () => {
  it('calculates the current operating occupancy from distinct table and bar-seat IDs', async () => {
    const { service, tableBuilder, seatBuilder, occupancyBuilder } =
      createCurrentOccupancyService({
        tableRows: [{ id: 'table-1' }, { id: 'table-2' }],
        seatRows: [{ id: 'seat-1' }, { id: 'seat-2' }],
        occupancyRows: [
          { serviceLocationId: 'table-1', barSeatId: null },
          { serviceLocationId: 'table-1', barSeatId: null },
          { serviceLocationId: 'table-2', barSeatId: null },
          { serviceLocationId: 'archived-table', barSeatId: null },
          { serviceLocationId: null, barSeatId: 'seat-2' },
          { serviceLocationId: null, barSeatId: 'seat-2' },
          { serviceLocationId: null, barSeatId: 'archived-seat' },
        ],
      });

    await expect(
      service.getCurrentServiceOccupancy('restaurant-1'),
    ).resolves.toEqual({
      tables: { total: 2, occupied: 2, available: 0 },
      barSeats: { total: 2, occupied: 1, available: 1 },
    });

    expect(tableBuilder.innerJoin).toHaveBeenCalledWith(
      Floor,
      'floor',
      'floor.id = location.floorId',
    );
    expect(tableBuilder.andWhere).toHaveBeenCalledWith(
      'location.deletedAt IS NULL',
    );
    expect(tableBuilder.andWhere).toHaveBeenCalledWith(
      'location.isEnabled = true',
    );
    expect(tableBuilder.andWhere).toHaveBeenCalledWith(
      'floor.deletedAt IS NULL',
    );
    expect(seatBuilder.andWhere).toHaveBeenCalledWith('seat.deletedAt IS NULL');
    expect(seatBuilder.andWhere).toHaveBeenCalledWith('seat.isEnabled = true');
    expect(occupancyBuilder.andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'OPEN' },
    );
  });

  it('groups only closed accounts by restaurant and currency without losing minor-unit precision', async () => {
    const { service, summaryBuilder, incompleteBuilder } =
      createAnalyticsReadService({
        summaryRows: [
          {
            currencyCode: 'ARS',
            closedAccountsCount: '2',
            totalMinor: '25001',
            averageTicketMinor: '12500.500000000000',
          },
          {
            currencyCode: 'USD',
            closedAccountsCount: '1',
            totalMinor: '99',
            averageTicketMinor: '99.000000000000',
          },
        ],
        incompleteClosedAccountsCount: 1,
      });
    const params = {
      restaurantId: 'restaurant-1',
      from: '2026-11-01',
      to: '2026-11-01',
      toExclusive: '2026-11-02',
      timezone: 'America/Argentina/Buenos_Aires',
    };

    await expect(service.getClosedAccountSummary(params)).resolves.toEqual({
      closedAccountsCount: 4,
      incompleteClosedAccountsCount: 1,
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
    });

    expect(summaryBuilder.where).toHaveBeenCalledWith(
      'account.restaurantId = :restaurantId',
      params,
    );
    expect(summaryBuilder.andWhere).toHaveBeenCalledWith(
      'account.status = :status',
      { status: 'CLOSED' },
    );
    expect(summaryBuilder.andWhere).toHaveBeenCalledWith(
      'account.finalTotalMinor IS NOT NULL',
    );
    expect(summaryBuilder.andWhere).toHaveBeenCalledWith(
      'account.finalCurrencyCode IS NOT NULL',
    );
    expect(incompleteBuilder.andWhere).toHaveBeenCalledWith(
      '(account.finalTotalMinor IS NULL OR account.finalCurrencyCode IS NULL)',
    );
  });

  it('uses local calendar boundaries and complete daily periods across a DST transition', async () => {
    const { service, evolutionBuilder } = createAnalyticsReadService({
      evolutionRows: [
        {
          period: '2026-03-08',
          currencyCode: 'USD',
          closedAccountsCount: '1',
          totalMinor: '101',
          averageTicketMinor: '101.000000000000',
        },
      ],
    });
    const params = {
      restaurantId: 'restaurant-1',
      from: '2026-03-08',
      to: '2026-03-09',
      toExclusive: '2026-03-10',
      timezone: 'America/New_York',
    };

    expect(
      service.resolveDateRange('2026-03-08', '2026-03-09', 'America/New_York'),
    ).toEqual({
      from: '2026-03-08',
      to: '2026-03-09',
      toExclusive: '2026-03-10',
    });

    await expect(
      service.getClosedAccountEvolution(params, 'day'),
    ).resolves.toEqual([
      {
        period: '2026-03-08',
        closedAccountsCount: 1,
        byCurrency: [
          {
            currencyCode: 'USD',
            totalMinor: '101',
            averageTicketMinor: '101.000000000000',
          },
        ],
      },
      {
        period: '2026-03-09',
        closedAccountsCount: 0,
        byCurrency: [
          {
            currencyCode: 'USD',
            totalMinor: '0',
            averageTicketMinor: null,
          },
        ],
      },
    ]);

    expect(evolutionBuilder.andWhere).toHaveBeenCalledWith(
      'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
    );
    expect(evolutionBuilder.andWhere).toHaveBeenCalledWith(
      'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
    );
    expect(service.periods(params, 'week')).toEqual([
      '2026-03-02',
      '2026-03-09',
    ]);
    expect(service.periods(params, 'month')).toEqual(['2026-03-01']);
  });

  it('returns zero-valued summaries when no closed accounts match the range', async () => {
    const { service } = createAnalyticsReadService();
    const params = {
      restaurantId: 'restaurant-1',
      from: '2026-11-01',
      to: '2026-11-01',
      toExclusive: '2026-11-02',
      timezone: 'America/Argentina/Buenos_Aires',
    };

    await expect(service.getClosedAccountSummary(params)).resolves.toEqual({
      closedAccountsCount: 0,
      incompleteClosedAccountsCount: 0,
      byCurrency: [],
    });
  });

  it('builds rolling calendar ranges without subtracting fixed-duration days', () => {
    const { service } = createAnalyticsReadService();

    expect(
      service.resolveRollingDateRange(
        '2026-11-11',
        7,
        'America/Argentina/Buenos_Aires',
      ),
    ).toEqual({
      from: '2026-11-05',
      to: '2026-11-11',
      toExclusive: '2026-11-12',
    });
  });
});
