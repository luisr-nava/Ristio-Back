import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import {
  AnalyticsRangeParameters,
  AnalyticsReadService,
} from '../analytics/analytics-read.service.js';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { Order, OrderKitchenStatus } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import {
  Reservation,
  ReservationStatus,
} from '../reservations/entities/reservation.entity.js';
import { ReservationLocation } from '../reservations/entities/reservation-location.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { ServiceLocation } from '../service-locations/entities/service-location.entity.js';
import { DashboardQueryDto } from './dto/dashboard-query.dto.js';

type KitchenCountRow = { status: OrderKitchenStatus; count: string };
type ReservationCountRow = { status: ReservationStatus; count: string };
type TopProductRow = {
  productId: string;
  productName: string;
  quantity: string;
};

@Injectable()
export class DashboardService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly analyticsReadService: AnalyticsReadService,
  ) {}

  async get(restaurantId: string, query: DashboardQueryDto) {
    const restaurant = await this.dataSource
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });

    if (!restaurant) {
      throw new NotFoundException({
        code: 'RESTAURANT_NOT_FOUND',
        message: 'Restaurante no encontrado.',
      });
    }

    const currentRange = this.analyticsReadService.resolveDateRange(
      undefined,
      undefined,
      restaurant.timezone,
    );
    const date = query.date ?? currentRange.to;
    const range = this.analyticsReadService.resolveDateRange(
      date,
      date,
      restaurant.timezone,
    );
    const evolutionRange = this.analyticsReadService.resolveRollingDateRange(
      date,
      7,
      restaurant.timezone,
    );
    const params: AnalyticsRangeParameters = {
      restaurantId,
      timezone: restaurant.timezone,
      ...range,
    };
    const evolutionParams: AnalyticsRangeParameters = {
      restaurantId,
      timezone: restaurant.timezone,
      ...evolutionRange,
    };

    const [
      sales,
      createdOrders,
      activeKitchen,
      floor,
      reservations,
      upcoming,
      topProducts,
      salesEvolution,
    ] = await Promise.all([
      this.analyticsReadService.getClosedAccountSummary(params),
      this.countCreatedOrders(params),
      this.activeKitchen(restaurantId),
      this.analyticsReadService.getCurrentServiceOccupancy(restaurantId),
      this.reservationStatistics(params),
      this.upcomingReservations(restaurantId),
      this.topProducts(params),
      this.analyticsReadService.getClosedAccountEvolution(
        evolutionParams,
        'day',
      ),
    ]);

    return {
      date,
      timezone: restaurant.timezone,
      sales: {
        closedAccounts: sales.closedAccountsCount,
        byCurrency: sales.byCurrency.map((currency) => ({
          currencyCode: currency.currencyCode,
          totalMinor: currency.totalMinor,
          averageTicketMinor: currency.averageTicketMinor,
        })),
      },
      orders: {
        created: createdOrders,
        activeKitchen,
      },
      floor,
      reservations: {
        ...reservations,
        upcoming,
      },
      topProducts,
      salesEvolution: salesEvolution.map((period) => ({
        date: period.period,
        closedAccounts: period.closedAccountsCount,
        byCurrency: period.byCurrency.map((currency) => ({
          currencyCode: currency.currencyCode,
          totalMinor: currency.totalMinor,
        })),
      })),
    };
  }

  private async countCreatedOrders(params: AnalyticsRangeParameters) {
    return this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .where('order.restaurantId = :restaurantId', params)
      .andWhere(
        'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .getCount();
  }

  private async activeKitchen(restaurantId: string) {
    const rows = await this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .innerJoin(Account, 'account', 'account.id = order.accountId')
      .select('order.kitchenStatus', 'status')
      .addSelect('COUNT(order.id)', 'count')
      .where('order.restaurantId = :restaurantId', { restaurantId })
      .andWhere('account.restaurantId = :restaurantId', { restaurantId })
      .andWhere('account.status = :status', { status: AccountStatus.OPEN })
      .groupBy('order.kitchenStatus')
      .getRawMany<KitchenCountRow>();
    const counts = new Map(rows.map((row) => [row.status, Number(row.count)]));

    return {
      unconfirmed: counts.get(OrderKitchenStatus.UNCONFIRMED) ?? 0,
      preparing: counts.get(OrderKitchenStatus.PREPARING) ?? 0,
      ready: counts.get(OrderKitchenStatus.READY) ?? 0,
    };
  }

  private async reservationStatistics(params: AnalyticsRangeParameters) {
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
      .getRawMany<ReservationCountRow>();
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

  private async upcomingReservations(restaurantId: string) {
    const reservations = await this.dataSource
      .getRepository(Reservation)
      .createQueryBuilder('reservation')
      .leftJoinAndSelect('reservation.serviceLocation', 'primaryTable')
      .where('reservation.restaurantId = :restaurantId', { restaurantId })
      .andWhere('reservation.deletedAt IS NULL')
      .andWhere('reservation.status IN (:...statuses)', {
        statuses: [ReservationStatus.PENDING, ReservationStatus.CONFIRMED],
      })
      .andWhere('reservation.startAt >= NOW()')
      .orderBy('reservation.startAt', 'ASC')
      .addOrderBy('reservation.id', 'ASC')
      .take(5)
      .getMany();

    const reservationIds = reservations.map((reservation) => reservation.id);
    const assignments = reservationIds.length
      ? await this.dataSource.getRepository(ReservationLocation).find({
          where: { reservationId: In(reservationIds) },
          relations: { serviceLocation: true },
          order: { reservationId: 'ASC', serviceLocationId: 'ASC' },
        })
      : [];
    const tablesByReservationId = new Map<string, ServiceLocation[]>();

    for (const assignment of assignments) {
      const tables = tablesByReservationId.get(assignment.reservationId) ?? [];
      tables.push(assignment.serviceLocation);
      tablesByReservationId.set(assignment.reservationId, tables);
    }

    return reservations.map((reservation) => {
      const assignedTables = tablesByReservationId.get(reservation.id) ?? [];
      const tables = assignedTables.length
        ? assignedTables
        : reservation.serviceLocation
          ? [reservation.serviceLocation]
          : [];

      return {
        id: reservation.id,
        customerName: reservation.customerName,
        partySize: reservation.partySize,
        startAt: reservation.startAt,
        status: reservation.status,
        tables: tables.map((table) => ({ id: table.id, name: table.name })),
      };
    });
  }

  private async topProducts(params: AnalyticsRangeParameters) {
    const rows = await this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder('item')
      .innerJoin(Order, 'order', 'order.id = item.orderId')
      .innerJoin(Account, 'account', 'account.id = order.accountId')
      .select('item.productId', 'productId')
      .addSelect('item.productName', 'productName')
      .addSelect('SUM(item.quantity)', 'quantity')
      .where('order.restaurantId = :restaurantId', params)
      .andWhere('account.restaurantId = :restaurantId', params)
      .andWhere('account.status = :status', { status: AccountStatus.CLOSED })
      .andWhere(
        'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .groupBy('item.productId')
      .addGroupBy('item.productName')
      .orderBy('SUM(item.quantity)', 'DESC')
      .addOrderBy('item.productName', 'ASC')
      .limit(5)
      .getRawMany<TopProductRow>();

    return rows.map((row) => ({
      productId: row.productId,
      productName: row.productName,
      quantity: Number(row.quantity),
    }));
  }
}
