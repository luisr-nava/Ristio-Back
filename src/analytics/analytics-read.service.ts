import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';

export type AnalyticsGroupBy = 'day' | 'week' | 'month';

export type AnalyticsDateRange = {
  from: string;
  to: string;
  toExclusive: string;
};

export type AnalyticsRangeParameters = AnalyticsDateRange & {
  restaurantId: string;
  timezone: string;
};

export type ClosedAccountCurrencySummary = {
  currencyCode: string;
  closedAccountsCount: number;
  totalMinor: string;
  averageTicketMinor: string;
};

export type ClosedAccountSummary = {
  closedAccountsCount: number;
  incompleteClosedAccountsCount: number;
  byCurrency: ClosedAccountCurrencySummary[];
};

export type ClosedAccountEvolutionPoint = {
  period: string;
  closedAccountsCount: number;
  byCurrency: Array<{
    currencyCode: string;
    totalMinor: string;
    averageTicketMinor: string | null;
  }>;
};

type ClosedAccountCurrencyRow = {
  currencyCode: string;
  closedAccountsCount: string;
  totalMinor: string;
  averageTicketMinor: string;
};

type ClosedAccountEvolutionRow = ClosedAccountCurrencyRow & {
  period: string;
};

type OccupancyRow = {
  serviceLocationId: string | null;
  barSeatId: string | null;
};

@Injectable()
export class AnalyticsReadService {
  constructor(private readonly dataSource: DataSource) {}

  resolveDateRange(
    from: string | undefined,
    to: string | undefined,
    timezone: string,
  ): AnalyticsDateRange {
    const today = this.localToday(timezone);
    const resolvedTo = to ?? today;
    const resolvedFrom = from ?? this.addCivilDays(today, -6);

    this.assertCivilDate(resolvedFrom);
    this.assertCivilDate(resolvedTo);

    if (resolvedFrom > resolvedTo) {
      throw new BadRequestException({
        code: 'REPORT_DATE_RANGE_INVALID',
        message: 'from no puede ser posterior a to.',
      });
    }

    return {
      from: resolvedFrom,
      to: resolvedTo,
      toExclusive: this.addCivilDays(resolvedTo, 1),
    };
  }

  resolveRollingDateRange(
    to: string,
    days: number,
    timezone: string,
  ): AnalyticsDateRange {
    this.assertCivilDate(to);

    if (!Number.isInteger(days) || days < 1) {
      throw new BadRequestException({
        code: 'REPORT_DATE_RANGE_INVALID',
        message: 'days debe ser un entero positivo.',
      });
    }

    this.localToday(timezone);

    return {
      from: this.addCivilDays(to, -(days - 1)),
      to,
      toExclusive: this.addCivilDays(to, 1),
    };
  }

  periods(
    range: Pick<AnalyticsDateRange, 'from' | 'to'>,
    groupBy: AnalyticsGroupBy,
  ): string[] {
    const start = this.periodStart(range.from, groupBy);
    const end = this.periodStart(range.to, groupBy);
    const periods: string[] = [];

    for (
      let current = start;
      current <= end;
      current = this.nextPeriod(current, groupBy)
    ) {
      periods.push(current);
    }

    return periods;
  }

  async getClosedAccountSummary(
    params: AnalyticsRangeParameters,
  ): Promise<ClosedAccountSummary> {
    const rows = await this.dataSource
      .getRepository(Account)
      .createQueryBuilder('account')
      .select('account.finalCurrencyCode', 'currencyCode')
      .addSelect('COUNT(account.id)', 'closedAccountsCount')
      .addSelect('SUM(CAST(account.finalTotalMinor AS numeric))', 'totalMinor')
      .addSelect(
        'AVG(CAST(account.finalTotalMinor AS numeric))',
        'averageTicketMinor',
      )
      .where('account.restaurantId = :restaurantId', params)
      .andWhere('account.status = :status', { status: AccountStatus.CLOSED })
      .andWhere(
        'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .andWhere('account.finalTotalMinor IS NOT NULL')
      .andWhere('account.finalCurrencyCode IS NOT NULL')
      .groupBy('account.finalCurrencyCode')
      .orderBy('account.finalCurrencyCode', 'ASC')
      .getRawMany<ClosedAccountCurrencyRow>();

    const incompleteClosedAccountsCount = await this.dataSource
      .getRepository(Account)
      .createQueryBuilder('account')
      .where('account.restaurantId = :restaurantId', params)
      .andWhere('account.status = :status', { status: AccountStatus.CLOSED })
      .andWhere(
        'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        '(account.finalTotalMinor IS NULL OR account.finalCurrencyCode IS NULL)',
      )
      .getCount();

    const byCurrency = rows.map((row) => ({
      currencyCode: row.currencyCode,
      closedAccountsCount: Number(row.closedAccountsCount),
      totalMinor: this.minorIntegerString(row.totalMinor),
      averageTicketMinor: this.minorDecimalString(row.averageTicketMinor),
    }));

    return {
      closedAccountsCount:
        byCurrency.reduce((total, row) => total + row.closedAccountsCount, 0) +
        incompleteClosedAccountsCount,
      incompleteClosedAccountsCount,
      byCurrency,
    };
  }

  async getClosedAccountEvolution(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ): Promise<ClosedAccountEvolutionPoint[]> {
    const truncation = groupBy;
    const periodExpression = `to_char(date_trunc('${truncation}', timezone(:timezone, %s)), 'YYYY-MM-DD')`;
    const rows = await this.dataSource
      .getRepository(Account)
      .createQueryBuilder('account')
      .select(periodExpression.replace('%s', 'account.closedAt'), 'period')
      .addSelect('account.finalCurrencyCode', 'currencyCode')
      .addSelect('COUNT(account.id)', 'closedAccountsCount')
      .addSelect('SUM(CAST(account.finalTotalMinor AS numeric))', 'totalMinor')
      .addSelect(
        'AVG(CAST(account.finalTotalMinor AS numeric))',
        'averageTicketMinor',
      )
      .where('account.restaurantId = :restaurantId', params)
      .andWhere('account.status = :status', { status: AccountStatus.CLOSED })
      .andWhere('account.finalTotalMinor IS NOT NULL')
      .andWhere('account.finalCurrencyCode IS NOT NULL')
      .andWhere(
        'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .groupBy(periodExpression.replace('%s', 'account.closedAt'))
      .addGroupBy('account.finalCurrencyCode')
      .getRawMany<ClosedAccountEvolutionRow>();

    const currencies = [...new Set(rows.map((row) => row.currencyCode))].sort();
    const rowsByPeriod = new Map<string, ClosedAccountEvolutionRow[]>();

    for (const row of rows) {
      const values = rowsByPeriod.get(row.period) ?? [];
      values.push(row);
      rowsByPeriod.set(row.period, values);
    }

    return this.periods(params, groupBy).map((period) => {
      const valuesByCurrency = new Map(
        (rowsByPeriod.get(period) ?? []).map((row) => [row.currencyCode, row]),
      );

      return {
        period,
        closedAccountsCount: (rowsByPeriod.get(period) ?? []).reduce(
          (total, row) => total + Number(row.closedAccountsCount),
          0,
        ),
        byCurrency: currencies.map((currencyCode) => {
          const row = valuesByCurrency.get(currencyCode);

          return {
            currencyCode,
            totalMinor: row ? this.minorIntegerString(row.totalMinor) : '0',
            averageTicketMinor: row
              ? this.minorDecimalString(row.averageTicketMinor)
              : null,
          };
        }),
      };
    });
  }

  async getCurrentServiceOccupancy(restaurantId: string) {
    const [tableRows, seatRows, occupancyRows] = await Promise.all([
      this.dataSource
        .getRepository(ServiceLocation)
        .createQueryBuilder('location')
        .innerJoin(Floor, 'floor', 'floor.id = location.floorId')
        .select('location.id', 'id')
        .where('location.restaurantId = :restaurantId', { restaurantId })
        .andWhere('location.type = :type', { type: ServiceLocationType.TABLE })
        .andWhere('location.deletedAt IS NULL')
        .andWhere('location.isEnabled = true')
        .andWhere('floor.restaurantId = :restaurantId', { restaurantId })
        .andWhere('floor.deletedAt IS NULL')
        .getRawMany<{ id: string }>(),
      this.dataSource
        .getRepository(BarSeat)
        .createQueryBuilder('seat')
        .innerJoin(ServiceLocation, 'bar', 'bar.id = seat.barId')
        .innerJoin(Floor, 'floor', 'floor.id = bar.floorId')
        .select('seat.id', 'id')
        .where('bar.restaurantId = :restaurantId', { restaurantId })
        .andWhere('bar.type = :type', { type: ServiceLocationType.BAR })
        .andWhere('bar.deletedAt IS NULL')
        .andWhere('bar.isEnabled = true')
        .andWhere('floor.restaurantId = :restaurantId', { restaurantId })
        .andWhere('floor.deletedAt IS NULL')
        .andWhere('seat.deletedAt IS NULL')
        .andWhere('seat.isEnabled = true')
        .getRawMany<{ id: string }>(),
      this.dataSource
        .getRepository(AccountLocation)
        .createQueryBuilder('location')
        .innerJoin(Account, 'account', 'account.id = location.accountId')
        .select('location.serviceLocationId', 'serviceLocationId')
        .addSelect('location.barSeatId', 'barSeatId')
        .where('account.restaurantId = :restaurantId', { restaurantId })
        .andWhere('account.status = :status', { status: AccountStatus.OPEN })
        .getRawMany<OccupancyRow>(),
    ]);
    const tableIds = new Set(tableRows.map((row) => row.id));
    const seatIds = new Set(seatRows.map((row) => row.id));
    const occupiedTableIds = new Set(
      occupancyRows
        .map((row) => row.serviceLocationId)
        .filter((id): id is string => id !== null && tableIds.has(id)),
    );
    const occupiedSeatIds = new Set(
      occupancyRows
        .map((row) => row.barSeatId)
        .filter((id): id is string => id !== null && seatIds.has(id)),
    );

    return {
      tables: {
        total: tableIds.size,
        occupied: occupiedTableIds.size,
        available: tableIds.size - occupiedTableIds.size,
      },
      barSeats: {
        total: seatIds.size,
        occupied: occupiedSeatIds.size,
        available: seatIds.size - occupiedSeatIds.size,
      },
    };
  }

  private localToday(timezone: string): string {
    const values = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const value = (type: string) =>
      values.find((part) => part.type === type)!.value;

    return `${value('year')}-${value('month')}-${value('day')}`;
  }

  private assertCivilDate(value: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException({
        code: 'REPORT_DATE_INVALID',
        message: 'Las fechas deben ser YYYY-MM-DD válidas.',
      });
    }

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new BadRequestException({
        code: 'REPORT_DATE_INVALID',
        message: 'Las fechas deben ser YYYY-MM-DD válidas.',
      });
    }
  }

  private addCivilDays(value: string, days: number): string {
    const [year, month, day] = value.split('-').map(Number);

    return new Date(Date.UTC(year, month - 1, day + days))
      .toISOString()
      .slice(0, 10);
  }

  private periodStart(value: string, groupBy: AnalyticsGroupBy): string {
    const [year, month, day] = value.split('-').map(Number);

    if (groupBy === 'day') return value;
    if (groupBy === 'month') {
      return `${year}-${String(month).padStart(2, '0')}-01`;
    }

    const date = new Date(Date.UTC(year, month - 1, day));
    const mondayOffset = (date.getUTCDay() + 6) % 7;

    return this.addCivilDays(value, -mondayOffset);
  }

  private nextPeriod(value: string, groupBy: AnalyticsGroupBy): string {
    if (groupBy === 'day') return this.addCivilDays(value, 1);
    if (groupBy === 'week') return this.addCivilDays(value, 7);

    const [year, month] = value.split('-').map(Number);

    return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }

  private minorIntegerString(value: string | number): string {
    const normalized = String(value);

    if (!/^-?\d+$/.test(normalized)) {
      throw new BadRequestException({
        code: 'REPORT_TOTAL_INVALID',
        message: 'Se encontró un importe histórico inválido.',
      });
    }

    return normalized;
  }

  private minorDecimalString(value: string | number): string {
    const normalized = String(value);

    if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
      throw new BadRequestException({
        code: 'REPORT_TOTAL_INVALID',
        message: 'Se encontró un importe histórico inválido.',
      });
    }

    return normalized;
  }
}
