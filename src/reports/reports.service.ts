import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { Order, OrderKitchenStatus } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { ReportsQueryDto } from './dto/reports-query.dto.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import {
  Reservation,
  ReservationStatus,
} from '../reservations/entities/reservation.entity.js';

type GroupBy = 'day' | 'week' | 'month';
type CurrencyTotal = { currencyCode: string; totalMinor: string };

@Injectable()
export class ReportsService {
  constructor(private readonly dataSource: DataSource) {}

  async get(restaurantId: string, query: ReportsQueryDto) {
    const restaurant = await this.dataSource
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });
    if (!restaurant) {
      throw new NotFoundException({
        code: 'RESTAURANT_NOT_FOUND',
        message: 'Restaurante no encontrado.',
      });
    }
    const range = this.resolveRange(query.from, query.to, restaurant.timezone);
    const groupBy = query.groupBy ?? 'day';
    const params = {
      restaurantId,
      from: range.from,
      toExclusive: range.toExclusive,
      timezone: restaurant.timezone,
    };
    const [consumption, orders, topProducts, reservations, evolution] =
      await Promise.all([
        this.historicalConsumption(params),
        this.orderStatistics(params),
        this.topProducts(params),
        this.reservationStatistics(params),
        this.evolution(params, groupBy, range),
      ]);
    return {
      period: {
        from: range.from,
        to: range.to,
        timezone: restaurant.timezone,
        groupBy,
      },
      consumption,
      orders,
      topProducts,
      reservations,
      evolution,
      ...(query.includeCurrent
        ? {
            current: await this.currentIndicators(
              restaurantId,
              this.resolveRange(undefined, undefined, restaurant.timezone),
              restaurant.timezone,
            ),
          }
        : {}),
    };
  }

  private async historicalConsumption(params: Record<string, string>) {
    const rows = await this.dataSource
      .getRepository(Account)
      .createQueryBuilder('account')
      .select('account.finalCurrencyCode', 'currencyCode')
      .addSelect('SUM(CAST(account.finalTotalMinor AS numeric))', 'totalMinor')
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
      .getRawMany<CurrencyTotal>();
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
    return {
      byCurrency: rows.map((row) => ({
        currencyCode: row.currencyCode,
        totalMinor: this.minorString(row.totalMinor),
      })),
      incompleteClosedAccountsCount,
    };
  }

  private async orderStatistics(params: Record<string, string>) {
    const row = await this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .innerJoin(Account, 'account', 'account.id = order.accountId')
      .select('COUNT(order.id)', 'total')
      .addSelect(
        "COUNT(order.id) FILTER (WHERE account.serviceType = 'DINE_IN')",
        'dineIn',
      )
      .addSelect(
        "COUNT(order.id) FILTER (WHERE account.serviceType = 'TAKEAWAY')",
        'takeaway',
      )
      .addSelect(
        "COUNT(order.id) FILTER (WHERE account.serviceType = 'DELIVERY')",
        'delivery',
      )
      .addSelect(
        "COUNT(order.id) FILTER (WHERE order.kitchenStatus = 'UNCONFIRMED')",
        'unconfirmed',
      )
      .addSelect(
        "COUNT(order.id) FILTER (WHERE order.kitchenStatus = 'PREPARING')",
        'preparing',
      )
      .addSelect(
        "COUNT(order.id) FILTER (WHERE order.kitchenStatus = 'READY')",
        'ready',
      )
      .where('order.restaurantId = :restaurantId', params)
      .andWhere(
        'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .getRawOne<{
        total: string;
        dineIn: string;
        takeaway: string;
        delivery: string;
        unconfirmed: string;
        preparing: string;
        ready: string;
      }>();
    return {
      total: Number(row?.total ?? 0),
      byServiceType: {
        DINE_IN: Number(row?.dineIn ?? 0),
        TAKEAWAY: Number(row?.takeaway ?? 0),
        DELIVERY: Number(row?.delivery ?? 0),
      },
      byKitchenStatus: {
        [OrderKitchenStatus.UNCONFIRMED]: Number(row?.unconfirmed ?? 0),
        [OrderKitchenStatus.PREPARING]: Number(row?.preparing ?? 0),
        [OrderKitchenStatus.READY]: Number(row?.ready ?? 0),
      },
    };
  }

  private async topProducts(params: Record<string, string>) {
    const rows = await this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder('item')
      .innerJoin(Order, 'order', 'order.id = item.orderId')
      .select('item.productId', 'productId')
      .addSelect('item.productName', 'productName')
      .addSelect('SUM(item.quantity)', 'quantity')
      .addSelect('COUNT(DISTINCT item.orderId)', 'ordersCount')
      .where('order.restaurantId = :restaurantId', params)
      .andWhere(
        'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .groupBy('item.productId')
      .addGroupBy('item.productName')
      .orderBy('SUM(item.quantity)', 'DESC')
      .addOrderBy('item.productName', 'ASC')
      .limit(10)
      .getRawMany<{
        productId: string;
        productName: string;
        quantity: string;
        ordersCount: string;
      }>();
    return rows.map((row) => ({
      productId: row.productId,
      productName: row.productName,
      quantity: Number(row.quantity),
      ordersCount: Number(row.ordersCount),
    }));
  }

  private async reservationStatistics(params: Record<string, string>) {
    const rows = await this.dataSource
      .getRepository(Reservation)
      .createQueryBuilder('reservation')
      .select('reservation.status', 'status')
      .addSelect('COUNT(DISTINCT reservation.id)', 'count')
      .where('reservation.restaurantId = :restaurantId', params)
      .andWhere('reservation.deletedAt IS NULL')
      .andWhere(
        'reservation.startAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'reservation.startAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .groupBy('reservation.status')
      .getRawMany<{ status: ReservationStatus; count: string }>();
    const counts = new Map(rows.map((row) => [row.status, Number(row.count)]));
    return {
      total: rows.reduce((total, row) => total + Number(row.count), 0),
      byStatus: {
        [ReservationStatus.PENDING]: counts.get(ReservationStatus.PENDING) ?? 0,
        [ReservationStatus.CONFIRMED]:
          counts.get(ReservationStatus.CONFIRMED) ?? 0,
        [ReservationStatus.SEATED]: counts.get(ReservationStatus.SEATED) ?? 0,
        [ReservationStatus.CANCELLED]:
          counts.get(ReservationStatus.CANCELLED) ?? 0,
        [ReservationStatus.COMPLETED]:
          counts.get(ReservationStatus.COMPLETED) ?? 0,
        [ReservationStatus.NO_SHOW]: counts.get(ReservationStatus.NO_SHOW) ?? 0,
      },
    };
  }

  private async evolution(
    params: Record<string, string>,
    groupBy: GroupBy,
    range: { from: string; to: string; toExclusive: string },
  ) {
    const truncation =
      groupBy === 'day' ? 'day' : groupBy === 'week' ? 'week' : 'month';
    const periodExpression = `to_char(date_trunc('${truncation}', timezone(:timezone, %s)), 'YYYY-MM-DD')`;
    const [orderRows, consumptionRows] = await Promise.all([
      this.dataSource
        .getRepository(Order)
        .createQueryBuilder('order')
        .select(periodExpression.replace('%s', 'order.createdAt'), 'period')
        .addSelect('COUNT(order.id)', 'ordersCount')
        .where('order.restaurantId = :restaurantId', params)
        .andWhere(
          'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
        )
        .andWhere(
          'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
        )
        .groupBy(periodExpression.replace('%s', 'order.createdAt'))
        .getRawMany<{ period: string; ordersCount: string }>(),
      this.dataSource
        .getRepository(Account)
        .createQueryBuilder('account')
        .select(periodExpression.replace('%s', 'account.closedAt'), 'period')
        .addSelect('account.finalCurrencyCode', 'currencyCode')
        .addSelect(
          'SUM(CAST(account.finalTotalMinor AS numeric))',
          'totalMinor',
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
        .getRawMany<{
          period: string;
          currencyCode: string;
          totalMinor: string;
        }>(),
    ]);
    const ordersByPeriod = new Map(
      orderRows.map((row) => [row.period, Number(row.ordersCount)]),
    );
    const currencyRowsByPeriod = new Map<string, CurrencyTotal[]>();
    const currencies = new Set<string>();
    for (const row of consumptionRows) {
      currencies.add(row.currencyCode);
      const values = currencyRowsByPeriod.get(row.period) ?? [];
      values.push({
        currencyCode: row.currencyCode,
        totalMinor: this.minorString(row.totalMinor),
      });
      currencyRowsByPeriod.set(row.period, values);
    }
    return this.periods(range, groupBy).map((period) => {
      const totals = new Map(
        (currencyRowsByPeriod.get(period) ?? []).map((row) => [
          row.currencyCode,
          row.totalMinor,
        ]),
      );
      return {
        period,
        ordersCount: ordersByPeriod.get(period) ?? 0,
        consumptionByCurrency: [...currencies].sort().map((currencyCode) => ({
          currencyCode,
          totalMinor: totals.get(currencyCode) ?? '0',
        })),
      };
    });
  }

  private async currentIndicators(
    restaurantId: string,
    range: { from: string; to: string; toExclusive: string },
    timezone: string,
  ) {
    const [locations, seats, occupancyRows, kitchenRows, upcomingReservations] =
      await Promise.all([
        this.dataSource.getRepository(ServiceLocation).find({
          where: { restaurantId, deletedAt: IsNull(), isEnabled: true },
        }),
        this.dataSource
          .getRepository(BarSeat)
          .createQueryBuilder('seat')
          .innerJoin(ServiceLocation, 'bar', 'bar.id = seat.barId')
          .where('bar.restaurantId = :restaurantId', { restaurantId })
          .andWhere('bar.deletedAt IS NULL')
          .andWhere('bar.isEnabled = true')
          .andWhere('seat.deletedAt IS NULL')
          .andWhere('seat.isEnabled = true')
          .getMany(),
        this.dataSource
          .getRepository(AccountLocation)
          .createQueryBuilder('location')
          .innerJoin(Account, 'account', 'account.id = location.accountId')
          .select('location.serviceLocationId', 'serviceLocationId')
          .addSelect('location.barSeatId', 'barSeatId')
          .where('account.restaurantId = :restaurantId', { restaurantId })
          .andWhere('account.status = :status', { status: AccountStatus.OPEN })
          .getRawMany<{
            serviceLocationId: string | null;
            barSeatId: string | null;
          }>(),
        this.dataSource
          .getRepository(Order)
          .createQueryBuilder('order')
          .select('order.kitchenStatus', 'status')
          .addSelect('COUNT(order.id)', 'count')
          .where('order.restaurantId = :restaurantId', { restaurantId })
          .andWhere(
            'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
          )
          .andWhere(
            'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
          )
          .groupBy('order.kitchenStatus')
          .setParameters({ ...range, restaurantId, timezone })
          .getRawMany<{ status: OrderKitchenStatus; count: string }>(),
        this.dataSource
          .getRepository(Reservation)
          .createQueryBuilder('reservation')
          .where('reservation.restaurantId = :restaurantId', { restaurantId })
          .andWhere('reservation.status = :status', {
            status: ReservationStatus.CONFIRMED,
          })
          .andWhere('reservation.deletedAt IS NULL')
          .andWhere('reservation.startAt >= NOW()')
          .getCount(),
      ]);
    const tableIds = new Set(
      locations
        .filter((location) => location.type === ServiceLocationType.TABLE)
        .map((location) => location.id),
    );
    const seatIds = new Set(seats.map((seat) => seat.id));
    const occupiedTables = new Set(
      occupancyRows
        .map((row) => row.serviceLocationId)
        .filter((id): id is string => id !== null && tableIds.has(id)),
    );
    const occupiedSeats = new Set(
      occupancyRows
        .map((row) => row.barSeatId)
        .filter((id): id is string => id !== null && seatIds.has(id)),
    );
    const kitchenCounts = new Map(
      kitchenRows.map((row) => [row.status, Number(row.count)]),
    );
    return {
      tables: {
        available: tableIds.size - occupiedTables.size,
        occupied: occupiedTables.size,
      },
      barSeats: {
        available: seatIds.size - occupiedSeats.size,
        occupied: occupiedSeats.size,
      },
      kitchenOrders: {
        [OrderKitchenStatus.UNCONFIRMED]:
          kitchenCounts.get(OrderKitchenStatus.UNCONFIRMED) ?? 0,
        [OrderKitchenStatus.PREPARING]:
          kitchenCounts.get(OrderKitchenStatus.PREPARING) ?? 0,
        [OrderKitchenStatus.READY]:
          kitchenCounts.get(OrderKitchenStatus.READY) ?? 0,
      },
      upcomingConfirmedReservations: upcomingReservations,
    };
  }

  private resolveRange(
    from: string | undefined,
    to: string | undefined,
    timezone: string,
  ) {
    const today = this.localToday(timezone);
    const resolvedTo = to ?? today;
    const resolvedFrom = from ?? this.addDays(today, -6);
    this.assertDate(resolvedFrom);
    this.assertDate(resolvedTo);
    if (resolvedFrom > resolvedTo) {
      throw new BadRequestException({
        code: 'REPORT_DATE_RANGE_INVALID',
        message: 'from no puede ser posterior a to.',
      });
    }
    return {
      from: resolvedFrom,
      to: resolvedTo,
      toExclusive: this.addDays(resolvedTo, 1),
    };
  }

  private localToday(timezone: string) {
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

  private assertDate(value: string) {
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

  private addDays(value: string, days: number) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days))
      .toISOString()
      .slice(0, 10);
  }

  private periods(range: { from: string; to: string }, groupBy: GroupBy) {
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

  private periodStart(value: string, groupBy: GroupBy) {
    const [year, month, day] = value.split('-').map(Number);
    if (groupBy === 'day') return value;
    if (groupBy === 'month')
      return `${year}-${String(month).padStart(2, '0')}-01`;
    const date = new Date(Date.UTC(year, month - 1, day));
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    return this.addDays(value, -mondayOffset);
  }

  private nextPeriod(value: string, groupBy: GroupBy) {
    if (groupBy === 'day') return this.addDays(value, 1);
    if (groupBy === 'week') return this.addDays(value, 7);
    const [year, month] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }

  private minorString(value: string | number) {
    const normalized = String(value);
    if (!/^-?\d+$/.test(normalized)) {
      throw new BadRequestException({
        code: 'REPORT_TOTAL_INVALID',
        message: 'Se encontró un importe histórico inválido.',
      });
    }
    return normalized;
  }
}
