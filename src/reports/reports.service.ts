import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { Order, OrderKitchenStatus } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { ReportsQueryDto, ReportSection } from './dto/reports-query.dto.js';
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
import {
  AnalyticsGroupBy,
  AnalyticsReadService,
  AnalyticsRangeParameters,
} from '../analytics/analytics-read.service.js';
import { Floor } from '../floors/entities/floor.entity.js';
import {
  Employee,
  EmployeeRole,
} from '../employees/entities/employee.entity.js';

type MenuProductRow = {
  productId: string;
  productName: string;
  quantity: string;
  ordersCount: string;
  attributedTotalMinor: string;
  currencyCode: string;
  total: string;
};

type TableServiceRow = {
  serviceLocationId: string;
  name: string;
  floorId: string | null;
  floorName: string | null;
  closedAccounts: string;
};

type TeamEmployeeRow = {
  employeeId: string;
  firstName: string;
  lastName: string;
  role: EmployeeRole;
  isActive: boolean;
  ordersCreated: string | null;
  accountsOpened: string | null;
  accountsClosed: string | null;
};

type ReservationSummaryRow = {
  total: string;
  pending: string;
  confirmed: string;
  seated: string;
  cancelled: string;
  completed: string;
  noShow: string;
  averagePartySize: string | null;
};

type ReservationEvolutionRow = {
  period: string;
  status: ReservationStatus;
  total: string;
};

@Injectable()
export class ReportsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly analyticsReadService: AnalyticsReadService,
  ) {}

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
    const range = this.analyticsReadService.resolveDateRange(
      query.from,
      query.to,
      restaurant.timezone,
    );
    const groupBy = query.groupBy ?? 'day';
    const params: AnalyticsRangeParameters = {
      restaurantId,
      from: range.from,
      to: range.to,
      toExclusive: range.toExclusive,
      timezone: restaurant.timezone,
    };

    if (query.sections?.length) {
      return this.selectedSections(params, groupBy, query);
    }

    const [closedAccountSummary, orders, topProducts, reservations, evolution] =
      await Promise.all([
        this.analyticsReadService.getClosedAccountSummary(params),
        this.orderStatistics(params),
        this.topProducts(params),
        this.reservationStatistics(params),
        this.evolution(params, groupBy),
      ]);
    return {
      period: {
        from: range.from,
        to: range.to,
        timezone: restaurant.timezone,
        groupBy,
      },
      consumption: {
        byCurrency: closedAccountSummary.byCurrency.map((currency) => ({
          currencyCode: currency.currencyCode,
          totalMinor: currency.totalMinor,
        })),
        incompleteClosedAccountsCount:
          closedAccountSummary.incompleteClosedAccountsCount,
      },
      orders,
      topProducts,
      reservations,
      evolution,
      ...(query.includeCurrent
        ? {
            current: await this.currentIndicators(
              restaurantId,
              this.analyticsReadService.resolveDateRange(
                undefined,
                undefined,
                restaurant.timezone,
              ),
              restaurant.timezone,
            ),
          }
        : {}),
    };
  }

  private async selectedSections(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
    query: ReportsQueryDto,
  ) {
    const sections = query.sections ?? [];
    if (sections.length !== 1) {
      throw new BadRequestException({
        code: 'REPORT_SECTION_COMBINATION_NOT_SUPPORTED',
        message: 'Solo se puede solicitar una sección de reporte a la vez.',
      });
    }

    switch (sections[0]) {
      case ReportSection.SALES:
        return this.salesSection(params, groupBy);
      case ReportSection.ORDERS:
        return this.ordersSection(params, groupBy);
      case ReportSection.MENU:
        return this.menuSection(params, query.page ?? 1, query.limit ?? 20);
      case ReportSection.TABLES:
        return this.tablesSection(params, query.page ?? 1, query.limit ?? 20);
      case ReportSection.TEAM:
        return this.teamSection(params, query.page ?? 1, query.limit ?? 20);
      case ReportSection.RESERVATIONS:
        return this.reservationsSection(params, groupBy);
      default:
        throw new BadRequestException({
          code: 'REPORT_SECTION_NOT_SUPPORTED',
          message: 'La sección solicitada no está disponible.',
        });
    }
  }

  private async salesSection(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ) {
    const [summary, evolution] = await Promise.all([
      this.analyticsReadService.getClosedAccountSummary(params),
      this.analyticsReadService.getClosedAccountEvolution(params, groupBy),
    ]);

    return {
      section: ReportSection.SALES,
      from: params.from,
      to: params.to,
      groupBy,
      timezone: params.timezone,
      summary: {
        closedAccounts: summary.closedAccountsCount,
        byCurrency: summary.byCurrency.map((currency) => ({
          currencyCode: currency.currencyCode,
          totalMinor: currency.totalMinor,
          averageTicketMinor: currency.averageTicketMinor,
        })),
      },
      evolution: evolution.map((period) => ({
        period: period.period,
        closedAccounts: period.closedAccountsCount,
        byCurrency: period.byCurrency.map((currency) => ({
          currencyCode: currency.currencyCode,
          totalMinor: currency.totalMinor,
        })),
      })),
    };
  }

  private async ordersSection(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ) {
    const [summary, evolution] = await Promise.all([
      this.orderStatistics(params),
      this.orderEvolution(params, groupBy),
    ]);

    return {
      section: ReportSection.ORDERS,
      from: params.from,
      to: params.to,
      groupBy,
      timezone: params.timezone,
      summary: {
        totalCreated: summary.total,
        byServiceType: summary.byServiceType,
        byKitchenStatus: summary.byKitchenStatus,
      },
      evolution: evolution.map((period) => ({
        period: period.period,
        ordersCreated: period.ordersCreated,
      })),
    };
  }

  private async menuSection(
    params: AnalyticsRangeParameters,
    page: number,
    limit: number,
  ) {
    const rows = await this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder('item')
      .innerJoin(Order, 'order', 'order.id = item.orderId')
      .innerJoin(Account, 'account', 'account.id = item.accountId')
      .select('item.productId', 'productId')
      .addSelect('item.productName', 'productName')
      .addSelect('item.currencyCode', 'currencyCode')
      .addSelect('SUM(item.quantity)', 'quantity')
      .addSelect('COUNT(DISTINCT item.orderId)', 'ordersCount')
      .addSelect(
        'SUM(CAST(item.unitPriceMinor AS numeric) * CAST(item.quantity AS numeric))',
        'attributedTotalMinor',
      )
      .addSelect('COUNT(*) OVER ()', 'total')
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
      .addGroupBy('item.currencyCode')
      .orderBy('SUM(item.quantity)', 'DESC')
      .addOrderBy('item.productId', 'ASC')
      .addOrderBy('item.productName', 'ASC')
      .addOrderBy('item.currencyCode', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getRawMany<MenuProductRow>();
    const total = Number(rows[0]?.total ?? 0);
    const totalPages = Math.ceil(total / limit);

    return {
      section: ReportSection.MENU,
      from: params.from,
      to: params.to,
      timezone: params.timezone,
      products: {
        data: rows.map((row) => ({
          productId: row.productId,
          productName: row.productName,
          quantity: Number(row.quantity),
          ordersCount: Number(row.ordersCount),
          attributedTotalMinor: String(row.attributedTotalMinor),
          currencyCode: row.currencyCode,
        })),
        meta: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
      },
    };
  }

  private async tablesSection(
    params: AnalyticsRangeParameters,
    page: number,
    limit: number,
  ) {
    const historicalQuery = this.dataSource
      .getRepository(AccountLocation)
      .createQueryBuilder('accountLocation')
      .innerJoin(Account, 'account', 'account.id = accountLocation.accountId')
      .innerJoin(
        ServiceLocation,
        'serviceLocation',
        'serviceLocation.id = accountLocation.serviceLocationId',
      )
      .leftJoin(Floor, 'floor', 'floor.id = serviceLocation.floorId')
      .where('account.restaurantId = :restaurantId', params)
      .andWhere('serviceLocation.restaurantId = :restaurantId', params)
      .andWhere('serviceLocation.type = :type', {
        type: ServiceLocationType.TABLE,
      })
      .andWhere('account.status = :status', { status: AccountStatus.CLOSED })
      .andWhere(
        'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      );
    const [current, rows, totalRow] = await Promise.all([
      this.analyticsReadService.getCurrentServiceOccupancy(params.restaurantId),
      historicalQuery
        .clone()
        .select('serviceLocation.id', 'serviceLocationId')
        .addSelect('serviceLocation.name', 'name')
        .addSelect('floor.id', 'floorId')
        .addSelect('floor.name', 'floorName')
        .addSelect('COUNT(DISTINCT account.id)', 'closedAccounts')
        .groupBy('serviceLocation.id')
        .addGroupBy('serviceLocation.name')
        .addGroupBy('floor.id')
        .addGroupBy('floor.name')
        .orderBy('COUNT(DISTINCT account.id)', 'DESC')
        .addOrderBy('serviceLocation.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getRawMany<TableServiceRow>(),
      historicalQuery
        .clone()
        .select('COUNT(DISTINCT serviceLocation.id)', 'total')
        .getRawOne<{ total: string }>(),
    ]);
    const total = Number(totalRow?.total ?? 0);
    const totalPages = Math.ceil(total / limit);

    return {
      section: ReportSection.TABLES,
      from: params.from,
      to: params.to,
      timezone: params.timezone,
      current,
      servicesByTable: {
        data: rows.map((row) => ({
          serviceLocationId: row.serviceLocationId,
          name: row.name,
          floor:
            row.floorId && row.floorName
              ? { id: row.floorId, name: row.floorName }
              : null,
          closedAccounts: Number(row.closedAccounts),
        })),
        meta: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
      },
      limitations: ['No se registra duración histórica de ocupación por mesa.'],
    };
  }

  private async teamSection(
    params: AnalyticsRangeParameters,
    page: number,
    limit: number,
  ) {
    const employeeQuery = this.dataSource
      .getRepository(Employee)
      .createQueryBuilder('employee')
      .where('employee.restaurantId = :restaurantId', params);
    const [rows, total] = await Promise.all([
      employeeQuery
        .clone()
        .leftJoin(
          (subQuery) =>
            subQuery
              .select('order.createdBy', 'employee_id')
              .addSelect('COUNT(order.id)', 'orders_created')
              .from(Order, 'order')
              .where('order.restaurantId = :restaurantId', params)
              .andWhere('order.createdBy IS NOT NULL')
              .andWhere(
                'order.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
              )
              .andWhere(
                'order.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
              )
              .groupBy('order.createdBy'),
          'order_metrics',
          'order_metrics.employee_id = employee.id',
        )
        .leftJoin(
          (subQuery) =>
            subQuery
              .select('account.openedBy', 'employee_id')
              .addSelect('COUNT(account.id)', 'accounts_opened')
              .from(Account, 'account')
              .where('account.restaurantId = :restaurantId', params)
              .andWhere('account.openedBy IS NOT NULL')
              .andWhere(
                'account.createdAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
              )
              .andWhere(
                'account.createdAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
              )
              .groupBy('account.openedBy'),
          'opened_account_metrics',
          'opened_account_metrics.employee_id = employee.id',
        )
        .leftJoin(
          (subQuery) =>
            subQuery
              .select('account.closedBy', 'employee_id')
              .addSelect('COUNT(account.id)', 'accounts_closed')
              .from(Account, 'account')
              .where('account.restaurantId = :restaurantId', params)
              .andWhere('account.status = :status', {
                status: AccountStatus.CLOSED,
              })
              .andWhere('account.closedBy IS NOT NULL')
              .andWhere(
                'account.closedAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
              )
              .andWhere(
                'account.closedAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
              )
              .groupBy('account.closedBy'),
          'closed_account_metrics',
          'closed_account_metrics.employee_id = employee.id',
        )
        .select('employee.id', 'employeeId')
        .addSelect('employee.firstName', 'firstName')
        .addSelect('employee.lastName', 'lastName')
        .addSelect('employee.role', 'role')
        .addSelect('employee.isActive', 'isActive')
        .addSelect('COALESCE(order_metrics.orders_created, 0)', 'ordersCreated')
        .addSelect(
          'COALESCE(opened_account_metrics.accounts_opened, 0)',
          'accountsOpened',
        )
        .addSelect(
          'COALESCE(closed_account_metrics.accounts_closed, 0)',
          'accountsClosed',
        )
        .orderBy('employee.lastName', 'ASC')
        .addOrderBy('employee.firstName', 'ASC')
        .addOrderBy('employee.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getRawMany<TeamEmployeeRow>(),
      employeeQuery.clone().getCount(),
    ]);
    const totalPages = Math.ceil(total / limit);

    return {
      section: ReportSection.TEAM,
      from: params.from,
      to: params.to,
      timezone: params.timezone,
      employees: {
        data: rows.map((row) => ({
          employeeId: row.employeeId,
          name: `${row.firstName} ${row.lastName}`.trim(),
          role: row.role,
          isActive: row.isActive,
          ordersCreated: Number(row.ordersCreated ?? 0),
          accountsOpened: Number(row.accountsOpened ?? 0),
          accountsClosed: Number(row.accountsClosed ?? 0),
        })),
        meta: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
      },
      limitations: [
        'Las operaciones realizadas por el Owner o por clientes QR no se atribuyen a empleados.',
        'No existe historial completo de actividad de cocina.',
      ],
    };
  }

  private async reservationsSection(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ) {
    const [summary, evolution] = await Promise.all([
      this.reservationReportSummary(params),
      this.reservationReportEvolution(params, groupBy),
    ]);

    return {
      section: ReportSection.RESERVATIONS,
      from: params.from,
      to: params.to,
      groupBy,
      timezone: params.timezone,
      summary: {
        total: summary.total,
        byStatus: summary.byStatus,
        cancellationRate: this.reservationRate(
          summary.byStatus[ReservationStatus.CANCELLED],
          summary.total,
        ),
        noShowRate: this.reservationRate(
          summary.byStatus[ReservationStatus.NO_SHOW],
          summary.total,
        ),
        averagePartySize: summary.averagePartySize,
      },
      evolution,
      limitations: [
        'El desglose refleja el estado actual de las reservas programadas en el período, no un historial de transiciones.',
        'Las tasas incluyen todas las reservas del período, incluso pendientes, confirmadas o futuras.',
      ],
    };
  }

  private async reservationReportSummary(params: AnalyticsRangeParameters) {
    const row = await this.dataSource
      .getRepository(Reservation)
      .createQueryBuilder('reservation')
      .select('COUNT(DISTINCT reservation.id)', 'total')
      .addSelect(
        "COUNT(DISTINCT reservation.id) FILTER (WHERE reservation.status = 'PENDING')",
        'pending',
      )
      .addSelect(
        "COUNT(DISTINCT reservation.id) FILTER (WHERE reservation.status = 'CONFIRMED')",
        'confirmed',
      )
      .addSelect(
        "COUNT(DISTINCT reservation.id) FILTER (WHERE reservation.status = 'SEATED')",
        'seated',
      )
      .addSelect(
        "COUNT(DISTINCT reservation.id) FILTER (WHERE reservation.status = 'CANCELLED')",
        'cancelled',
      )
      .addSelect(
        "COUNT(DISTINCT reservation.id) FILTER (WHERE reservation.status = 'COMPLETED')",
        'completed',
      )
      .addSelect(
        "COUNT(DISTINCT reservation.id) FILTER (WHERE reservation.status = 'NO_SHOW')",
        'noShow',
      )
      .addSelect(
        'AVG(CAST(reservation.partySize AS numeric))',
        'averagePartySize',
      )
      .where('reservation.restaurantId = :restaurantId', params)
      .andWhere('reservation.deletedAt IS NULL')
      .andWhere(
        'reservation.startAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'reservation.startAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .getRawOne<ReservationSummaryRow>();

    const byStatus = this.reservationStatusCounts({
      [ReservationStatus.PENDING]: Number(row?.pending ?? 0),
      [ReservationStatus.CONFIRMED]: Number(row?.confirmed ?? 0),
      [ReservationStatus.SEATED]: Number(row?.seated ?? 0),
      [ReservationStatus.CANCELLED]: Number(row?.cancelled ?? 0),
      [ReservationStatus.COMPLETED]: Number(row?.completed ?? 0),
      [ReservationStatus.NO_SHOW]: Number(row?.noShow ?? 0),
    });

    return {
      total: Number(row?.total ?? 0),
      byStatus,
      averagePartySize: Number(row?.averagePartySize ?? 0),
    };
  }

  private async reservationReportEvolution(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ) {
    const periodExpression = `to_char(date_trunc('${groupBy}', timezone(:timezone, reservation.startAt)), 'YYYY-MM-DD')`;
    const rows = await this.dataSource
      .getRepository(Reservation)
      .createQueryBuilder('reservation')
      .select(periodExpression, 'period')
      .addSelect('reservation.status', 'status')
      .addSelect('COUNT(DISTINCT reservation.id)', 'total')
      .where('reservation.restaurantId = :restaurantId', params)
      .andWhere('reservation.deletedAt IS NULL')
      .andWhere(
        'reservation.startAt >= (CAST(:from AS date) AT TIME ZONE :timezone)',
      )
      .andWhere(
        'reservation.startAt < (CAST(:toExclusive AS date) AT TIME ZONE :timezone)',
      )
      .groupBy(periodExpression)
      .addGroupBy('reservation.status')
      .getRawMany<ReservationEvolutionRow>();
    const countsByPeriod = new Map<string, Map<ReservationStatus, number>>();

    for (const row of rows) {
      const counts = countsByPeriod.get(row.period) ?? new Map();
      counts.set(row.status, Number(row.total));
      countsByPeriod.set(row.period, counts);
    }

    return this.analyticsReadService.periods(params, groupBy).map((period) => {
      const counts = countsByPeriod.get(period) ?? new Map();
      const byStatus = this.reservationStatusCounts({
        [ReservationStatus.PENDING]: counts.get(ReservationStatus.PENDING) ?? 0,
        [ReservationStatus.CONFIRMED]:
          counts.get(ReservationStatus.CONFIRMED) ?? 0,
        [ReservationStatus.SEATED]: counts.get(ReservationStatus.SEATED) ?? 0,
        [ReservationStatus.CANCELLED]:
          counts.get(ReservationStatus.CANCELLED) ?? 0,
        [ReservationStatus.COMPLETED]:
          counts.get(ReservationStatus.COMPLETED) ?? 0,
        [ReservationStatus.NO_SHOW]: counts.get(ReservationStatus.NO_SHOW) ?? 0,
      });

      return {
        period,
        total: Object.values(byStatus).reduce(
          (total, count) => total + count,
          0,
        ),
        byStatus,
      };
    });
  }

  private reservationStatusCounts(values: Record<ReservationStatus, number>) {
    return {
      [ReservationStatus.PENDING]: values[ReservationStatus.PENDING],
      [ReservationStatus.CONFIRMED]: values[ReservationStatus.CONFIRMED],
      [ReservationStatus.SEATED]: values[ReservationStatus.SEATED],
      [ReservationStatus.CANCELLED]: values[ReservationStatus.CANCELLED],
      [ReservationStatus.COMPLETED]: values[ReservationStatus.COMPLETED],
      [ReservationStatus.NO_SHOW]: values[ReservationStatus.NO_SHOW],
    };
  }

  private reservationRate(count: number, total: number) {
    if (!total) return 0;

    return Number(((count / total) * 100).toFixed(2));
  }

  private async orderStatistics(params: AnalyticsRangeParameters) {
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

  private async topProducts(params: AnalyticsRangeParameters) {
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
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ) {
    const [ordersEvolution, consumptionEvolution] = await Promise.all([
      this.orderEvolution(params, groupBy),
      this.analyticsReadService.getClosedAccountEvolution(params, groupBy),
    ]);
    const ordersByPeriod = new Map(
      ordersEvolution.map((period) => [period.period, period.ordersCreated]),
    );
    return consumptionEvolution.map((consumption) => {
      return {
        period: consumption.period,
        ordersCount: ordersByPeriod.get(consumption.period) ?? 0,
        consumptionByCurrency: consumption.byCurrency.map((currency) => ({
          currencyCode: currency.currencyCode,
          totalMinor: currency.totalMinor,
        })),
      };
    });
  }

  private async orderEvolution(
    params: AnalyticsRangeParameters,
    groupBy: AnalyticsGroupBy,
  ) {
    const truncation =
      groupBy === 'day' ? 'day' : groupBy === 'week' ? 'week' : 'month';
    const periodExpression = `to_char(date_trunc('${truncation}', timezone(:timezone, %s)), 'YYYY-MM-DD')`;
    const rows = await this.dataSource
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
      .getRawMany<{ period: string; ordersCount: string }>();
    const countsByPeriod = new Map(
      rows.map((row) => [row.period, Number(row.ordersCount)]),
    );

    return this.analyticsReadService.periods(params, groupBy).map((period) => ({
      period,
      ordersCreated: countsByPeriod.get(period) ?? 0,
    }));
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
}
