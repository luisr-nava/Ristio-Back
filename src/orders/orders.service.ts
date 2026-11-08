import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, In, IsNull } from 'typeorm';
import { Product } from '../menu/entities/product.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import {
  Account,
  AccountServiceType,
  AccountStatus,
  WaiterCallStatus,
} from './entities/account.entity.js';
import { AccountLocation } from './entities/account-location.entity.js';
import { Order, OrderKitchenStatus } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import {
  CreateAccountDto,
  CreateOrderDto,
  ListAccountsDto,
  ListOrdersDto,
  UpdateAccountDto,
  UpdateOrderDto,
} from './dto/orders.dto.js';

@Injectable()
export class OrdersService {
  constructor(private readonly ds: DataSource) {}

  async createAccount(
    restaurantId: string,
    openedBy: string,
    dto: CreateAccountDto,
  ) {
    if (dto.serviceType !== AccountServiceType.DINE_IN)
      throw new BadRequestException({
        code: 'ACCOUNT_SERVICE_TYPE_INVALID',
        message: 'Las cuentas sin salón se crean con la primera comanda.',
      });
    const account = await this.ds.transaction(async (m) =>
      this.createAccountInTransaction(m, restaurantId, openedBy, dto),
    );
    return this.accountResponse(
      account,
      await this.restaurantCurrency(this.ds.manager, restaurantId),
      [],
    );
  }

  async createGuestTableAccount(
    restaurantId: string,
    tableId: string,
    customerReference?: string,
  ) {
    const account = await this.ds.transaction(async (m) =>
      this.createAccountInTransaction(m, restaurantId, null, {
        serviceType: AccountServiceType.DINE_IN,
        serviceLocationIds: [tableId],
        customerReference,
      }),
    );
    return this.accountResponse(
      account,
      await this.restaurantCurrency(this.ds.manager, restaurantId),
      [],
    );
  }

  async createOrder(
    restaurantId: string,
    createdBy: string | null,
    dto: CreateOrderDto,
    guestLocationId?: string,
  ) {
    return this.ds.transaction(async (m) => {
      if (!!dto.accountId === !!dto.account)
        throw new BadRequestException({
          code: 'ORDER_ACCOUNT_REQUIRED',
          message:
            'Debe indicar una cuenta existente o los datos para crearla.',
        });
      let account: Account;
      if (dto.accountId) {
        account = (await m.getRepository(Account).findOne({
          where: { id: dto.accountId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        })) as Account;
        if (!account)
          this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
      } else {
        if (dto.account!.serviceType === AccountServiceType.DINE_IN)
          throw new BadRequestException({
            code: 'ORDER_ACCOUNT_REQUIRED',
            message: 'Las comandas de salón requieren una cuenta abierta.',
          });
        account = await this.createAccountInTransaction(
          m,
          restaurantId,
          createdBy,
          dto.account!,
        );
      }
      if (account.status !== AccountStatus.OPEN)
        throw new ConflictException({
          code: 'ACCOUNT_CLOSED',
          message: 'La cuenta está cerrada.',
        });
      if (
        guestLocationId &&
        (account.serviceType !== AccountServiceType.DINE_IN ||
          !(await m.getRepository(AccountLocation).findOneBy({
            accountId: account.id,
            serviceLocationId: guestLocationId,
          })))
      )
        throw new ConflictException({
          code: 'GUEST_ACCOUNT_FORBIDDEN',
          message: 'La sesión no corresponde a esta cuenta.',
        });
      const products = await m.getRepository(Product).find({
        where: {
          id: In(dto.items.map((item) => item.productId)),
          restaurantId,
          deletedAt: IsNull(),
          isAvailable: true,
        },
      });
      if (
        products.length !== dto.items.length ||
        new Set(dto.items.map((i) => i.productId)).size !== dto.items.length
      )
        this.notFound(
          'PRODUCT_NOT_FOUND',
          'Uno o más productos no están disponibles.',
        );
      const restaurant = await m
        .getRepository(Restaurant)
        .findOneBy({ id: restaurantId });
      const order = await m.getRepository(Order).save({
        restaurantId,
        accountId: account.id,
        createdBy,
        notes: dto.notes ?? null,
        kitchenStatus: OrderKitchenStatus.UNCONFIRMED,
      });
      const productsById = new Map(
        products.map((product) => [product.id, product]),
      );
      await m.getRepository(OrderItem).save(
        dto.items.map((item) => {
          const product = productsById.get(item.productId)!;
          return {
            orderId: order.id,
            productId: product.id,
            accountId: account.id,
            productName: product.name,
            unitPriceMinor: product.priceMinor,
            currencyCode: restaurant!.currencyCode,
            quantity: item.quantity,
            notes: item.notes ?? null,
          };
        }),
      );
      return this.orderResponse(m, order);
    });
  }

  async listAccounts(restaurantId: string, q: ListAccountsDto) {
    const result = await this.paginate(
      this.ds
        .getRepository(Account)
        .createQueryBuilder('account')
        .where('account.restaurantId=:restaurantId', { restaurantId }),
      q,
      { createdAt: 'account.createdAt', closedAt: 'account.closedAt' },
    );
    return {
      ...result,
      data: await this.accountResponses(restaurantId, result.data),
    };
  }

  async listOrders(restaurantId: string, q: ListOrdersDto, accountId?: string) {
    if (accountId && q.includeMetrics) {
      throw new ForbiddenException({
        code: 'GUEST_METRICS_FORBIDDEN',
        message: 'No tenés permisos para consultar métricas del restaurante.',
      });
    }

    const query = this.ds
      .getRepository(Order)
      .createQueryBuilder('order')
      .innerJoin(Account, 'account', 'account.id=order.accountId')
      .where('order.restaurantId=:restaurantId', { restaurantId });

    if (accountId) query.andWhere('order.accountId=:accountId', { accountId });

    if (q.serviceTypes?.length) {
      query.andWhere('account.serviceType IN (:...serviceTypes)', {
        serviceTypes: q.serviceTypes,
      });
    }

    if (q.accountStatus) {
      query.andWhere('account.status=:accountStatus', {
        accountStatus: q.accountStatus,
      });
    }

    if (q.search) {
      query.andWhere(
        '(account.customerReference ILIKE :search OR account.contactName ILIKE :search)',
        { search: `%${q.search}%` },
      );
    }

    if (q.date) {
      const restaurant = await this.ds
        .getRepository(Restaurant)
        .findOneBy({ id: restaurantId });
      if (!restaurant)
        this.notFound('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.');
      const { date, nextDate } = this.restaurantDayRange(q.date);
      query
        .andWhere(
          'order.createdAt >= (CAST(:date AS date) AT TIME ZONE :timezone)',
        )
        .andWhere(
          'order.createdAt < (CAST(:nextDate AS date) AT TIME ZONE :timezone)',
        )
        .setParameters({ date, nextDate, timezone: restaurant!.timezone });
    }

    const result = await this.paginate(query, q, {
      createdAt: 'order.createdAt',
      updatedAt: 'order.updatedAt',
    });
    const data = await this.kitchenOrderResponses(result.data, accountId);

    if (!q.includeMetrics) {
      return {
        ...result,
        data,
      };
    }

    return {
      ...result,
      data,
      metrics: await this.pickupOrderMetrics(restaurantId),
    };
  }

  async getAccount(restaurantId: string, id: string) {
    const account = await this.ds
      .getRepository(Account)
      .findOneBy({ id, restaurantId });
    if (!account) this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
    const items = await this.ds
      .getRepository(OrderItem)
      .find({ where: { accountId: account!.id } });
    const orders = items.length
      ? await this.ds.getRepository(Order).find({
          where: { id: In(items.map((item) => item.orderId)) },
          order: { createdAt: 'ASC', id: 'ASC' },
        })
      : [];
    const currencyCode = await this.restaurantCurrency(
      this.ds.manager,
      restaurantId,
    );
    return {
      ...this.accountResponse(account!, currencyCode, items),
      orders: orders.map((order) => ({
        ...order,
        items: items.filter((item) => item.orderId === order.id),
      })),
    };
  }

  async getOrder(restaurantId: string, id: string, accountId?: string) {
    const order = await this.ds
      .getRepository(Order)
      .findOneBy({ id, restaurantId, ...(accountId ? { accountId } : {}) });
    if (!order) this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
    return this.orderResponse(this.ds.manager, order!, accountId);
  }

  async updateAccount(
    restaurantId: string,
    id: string,
    closedBy: string | null,
    dto: UpdateAccountDto,
    guest?: {
      accountId: string;
      serviceLocationId: string;
    },
  ) {
    const account = await this.ds.transaction(async (m) => {
      const account = await m.getRepository(Account).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!account) this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');

      if (guest) {
        if (
          id !== guest.accountId ||
          account!.serviceType !== AccountServiceType.DINE_IN ||
          account!.status !== AccountStatus.OPEN ||
          !(await m.getRepository(AccountLocation).findOneBy({
            accountId: account!.id,
            serviceLocationId: guest.serviceLocationId,
          }))
        ) {
          this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
        }
        if (
          dto.status !== undefined ||
          dto.waiterCallStatus !== WaiterCallStatus.PENDING ||
          Object.keys(dto).length !== 1
        ) {
          throw new ForbiddenException({
            code: 'GUEST_ACCOUNT_UPDATE_FORBIDDEN',
            message: 'Solo podés solicitar atención para tu cuenta.',
          });
        }
        if (account!.waiterCallStatus === WaiterCallStatus.PENDING) {
          return account!;
        }
        account!.waiterCallStatus = WaiterCallStatus.PENDING;
        return m.getRepository(Account).save(account!);
      }

      if (dto.waiterCallStatus !== undefined) {
        if (
          dto.status !== undefined ||
          dto.waiterCallStatus !== WaiterCallStatus.ATTENDED
        ) {
          throw new ForbiddenException({
            code: 'WAITER_CALL_UPDATE_FORBIDDEN',
            message: 'Solo podés marcar una llamada pendiente como atendida.',
          });
        }
        if (account!.serviceType !== AccountServiceType.DINE_IN)
          throw new ConflictException({
            code: 'WAITER_CALL_UNAVAILABLE',
            message: 'La cuenta no corresponde a una atención en salón.',
          });
        if (account!.status !== AccountStatus.OPEN)
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta está cerrada.',
          });
        if (account!.waiterCallStatus !== WaiterCallStatus.PENDING)
          throw new ConflictException({
            code: 'WAITER_CALL_NOT_PENDING',
            message: 'No hay una llamada pendiente para atender.',
          });
        account!.waiterCallStatus = WaiterCallStatus.ATTENDED;
        return m.getRepository(Account).save(account!);
      }

      if (dto.status === AccountStatus.CLOSED) {
        if (account!.status === AccountStatus.CLOSED)
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta ya está cerrada.',
          });
        const consumption = await this.accountConsumption(
          m,
          account!,
          await this.restaurantCurrency(m, restaurantId),
        );
        account!.finalTotalMinor = consumption.totalMinor;
        account!.finalCurrencyCode = consumption.currencyCode;
        account!.status = AccountStatus.CLOSED;
        account!.closedBy = closedBy;
        account!.closedAt = new Date();
        account!.waiterCallStatus = WaiterCallStatus.NONE;
      }
      return m.getRepository(Account).save(account!);
    });
    return this.accountResponse(
      account,
      await this.restaurantCurrency(this.ds.manager, restaurantId),
      await this.ds
        .getRepository(OrderItem)
        .find({ where: { accountId: account.id } }),
    );
  }

  async updateOrder(restaurantId: string, id: string, dto: UpdateOrderDto) {
    const order = await this.ds.transaction(async (m) => {
      const order = await m.getRepository(Order).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
      if ((dto.itemIdsToAccountId?.length ?? 0) > 0 || dto.targetAccountId) {
        if (!dto.itemIdsToAccountId?.length || !dto.targetAccountId) {
          throw new BadRequestException({
            code: 'ORDER_ITEM_REASSIGNMENT_INVALID',
            message: 'Debe indicar consumos y cuenta destino.',
          });
        }
        const target = await m.getRepository(Account).findOne({
          where: { id: dto.targetAccountId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          !target ||
          target.status !== AccountStatus.OPEN ||
          target.serviceType !== AccountServiceType.DINE_IN
        )
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta destino no está disponible.',
          });
        const items = await m.getRepository(OrderItem).find({
          where: { id: In(dto.itemIdsToAccountId), orderId: order!.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (items.length !== dto.itemIdsToAccountId.length)
          this.notFound('ORDER_ITEM_NOT_FOUND', 'Consumo no encontrado.');
        const sourceIds = [...new Set(items.map((item) => item.accountId))];
        const sources = await m.getRepository(Account).find({
          where: { id: In(sourceIds), restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          sources.length !== sourceIds.length ||
          sources.some(
            (account) =>
              account.status !== AccountStatus.OPEN ||
              account.serviceType !== AccountServiceType.DINE_IN,
          )
        )
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta de origen no está disponible.',
          });
        const locations = await m
          .getRepository(AccountLocation)
          .find({ where: { accountId: In([...sourceIds, target.id]) } });
        const targetLocations = new Set(
          locations
            .filter((location) => location.accountId === target.id)
            .map(
              (location) => location.serviceLocationId ?? location.barSeatId,
            ),
        );
        if (
          sources.some(
            (source) =>
              !locations
                .filter((location) => location.accountId === source.id)
                .some((location) =>
                  targetLocations.has(
                    location.serviceLocationId ?? location.barSeatId,
                  ),
                ),
          )
        )
          throw new ConflictException({
            code: 'ACCOUNT_LOCATION_MISMATCH',
            message: 'Las cuentas no pertenecen a la misma atención.',
          });
        for (const item of items) item.accountId = target.id;
        await m.getRepository(OrderItem).save(items);
      }
      if (dto.kitchenStatus) order!.kitchenStatus = dto.kitchenStatus;
      if (dto.notes !== undefined) order!.notes = dto.notes;
      return m.getRepository(Order).save(order!);
    });
    return this.orderResponse(this.ds.manager, order);
  }

  private async createAccountInTransaction(
    m: DataSource['manager'],
    restaurantId: string,
    openedBy: string | null,
    dto: CreateAccountDto,
  ) {
    if (
      dto.serviceType === AccountServiceType.DELIVERY &&
      (!dto.contactName || !dto.contactPhone || !dto.deliveryAddress)
    )
      throw new BadRequestException({
        code: 'DELIVERY_DETAILS_REQUIRED',
        message: 'Delivery requiere contacto y dirección.',
      });
    const account = await m.getRepository(Account).save({
      restaurantId,
      serviceType: dto.serviceType,
      openedBy,
      customerReference: dto.customerReference ?? null,
      contactName: dto.contactName ?? null,
      contactPhone: dto.contactPhone ?? null,
      deliveryAddress: dto.deliveryAddress ?? null,
    });
    if (dto.serviceType === AccountServiceType.DINE_IN) {
      const ids = dto.serviceLocationIds ?? [];
      if (!ids.length && !dto.barSeatId)
        throw new BadRequestException({
          code: 'ACCOUNT_LOCATION_REQUIRED',
          message: 'La cuenta de salón requiere una ubicación.',
        });
      const locations = ids.length
        ? await m.getRepository(ServiceLocation).find({
            where: {
              id: In(ids),
              restaurantId,
              type: ServiceLocationType.TABLE,
              deletedAt: IsNull(),
              isEnabled: true,
            },
            lock: { mode: 'pessimistic_write' },
          })
        : [];
      if (locations.length !== ids.length)
        this.notFound('SERVICE_LOCATION_NOT_FOUND', 'Mesa no disponible.');
      if (dto.barSeatId) {
        const seat = await m.getRepository(BarSeat).findOne({
          where: { id: dto.barSeatId, deletedAt: IsNull(), isEnabled: true },
          lock: { mode: 'pessimistic_write' },
        });
        if (!seat)
          this.notFound('BAR_SEAT_NOT_FOUND', 'Asiento no disponible.');
        const occupied = await m
          .getRepository(AccountLocation)
          .createQueryBuilder('location')
          .innerJoin(Account, 'account', 'account.id=location.accountId')
          .where('location.barSeatId=:seatId', { seatId: seat.id })
          .andWhere('account.status=:status', { status: AccountStatus.OPEN })
          .getExists();
        if (occupied)
          throw new ConflictException({
            code: 'BAR_SEAT_OCCUPIED',
            message: 'El asiento ya está ocupado.',
          });
        await m
          .getRepository(AccountLocation)
          .save({ accountId: account.id, barSeatId: seat.id });
      }
      if (locations.length)
        await m.getRepository(AccountLocation).save(
          locations.map((location) => ({
            accountId: account.id,
            serviceLocationId: location.id,
          })),
        );
    }
    return account;
  }

  private async orderResponse(
    m: DataSource['manager'],
    order: Order,
    accountId?: string,
  ) {
    const items = await m.getRepository(OrderItem).find({
      where: { orderId: order.id, ...(accountId ? { accountId } : {}) },
    });
    return {
      ...order,
      items,
      totalMinor: items.reduce(
        (total, item) => total + item.unitPriceMinor * item.quantity,
        0,
      ),
    };
  }

  private async accountResponses(restaurantId: string, accounts: Account[]) {
    if (!accounts.length) return [];
    const currencyCode = await this.restaurantCurrency(
      this.ds.manager,
      restaurantId,
    );
    const items = await this.ds.getRepository(OrderItem).find({
      where: { accountId: In(accounts.map((account) => account.id)) },
    });
    const itemsByAccount = new Map<string, OrderItem[]>();
    for (const item of items) {
      const current = itemsByAccount.get(item.accountId) ?? [];
      current.push(item);
      itemsByAccount.set(item.accountId, current);
    }
    return accounts.map((account) =>
      this.accountResponse(
        account,
        currencyCode,
        itemsByAccount.get(account.id) ?? [],
      ),
    );
  }

  private async accountConsumption(
    manager: DataSource['manager'],
    account: Account,
    restaurantCurrencyCode: string,
  ) {
    if (
      account.status === AccountStatus.CLOSED &&
      account.finalTotalMinor !== null &&
      account.finalTotalMinor !== undefined &&
      account.finalCurrencyCode
    ) {
      return {
        totalMinor: account.finalTotalMinor,
        currencyCode: account.finalCurrencyCode,
      };
    }
    const items = await manager
      .getRepository(OrderItem)
      .find({ where: { accountId: account.id } });
    return this.itemsConsumption(items, restaurantCurrencyCode);
  }

  private accountResponse(
    account: Account,
    restaurantCurrencyCode: string,
    items?: OrderItem[],
  ) {
    const consumption =
      account.status === AccountStatus.CLOSED &&
      account.finalTotalMinor !== null &&
      account.finalTotalMinor !== undefined &&
      account.finalCurrencyCode
        ? {
            totalMinor: account.finalTotalMinor,
            currencyCode: account.finalCurrencyCode,
          }
        : this.itemsConsumption(items ?? [], restaurantCurrencyCode);
    const { finalTotalMinor, finalCurrencyCode, ...publicAccount } = account;
    return {
      ...publicAccount,
      totalMinor: consumption.totalMinor,
      currencyCode: consumption.currencyCode,
    };
  }

  private itemsConsumption(items: OrderItem[], restaurantCurrencyCode: string) {
    const currencies = new Set(items.map((item) => item.currencyCode));
    if (currencies.size > 1) {
      throw new ConflictException({
        code: 'ACCOUNT_CURRENCY_MISMATCH',
        message: 'Los consumos de la cuenta no tienen una moneda consistente.',
      });
    }
    let totalMinor = 0;
    for (const item of items) {
      const amount = item.unitPriceMinor * item.quantity;
      if (
        !Number.isInteger(item.unitPriceMinor) ||
        !Number.isInteger(item.quantity) ||
        item.quantity <= 0 ||
        !Number.isSafeInteger(amount) ||
        !Number.isSafeInteger(totalMinor + amount)
      ) {
        throw new ConflictException({
          code: 'ACCOUNT_CONSUMPTION_INVALID',
          message: 'La cuenta contiene un consumo inválido.',
        });
      }
      totalMinor += amount;
    }
    return {
      totalMinor,
      currencyCode: currencies.values().next().value ?? restaurantCurrencyCode,
    };
  }

  private async restaurantCurrency(
    manager: DataSource['manager'],
    restaurantId: string,
  ) {
    const restaurant = await manager
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });
    if (!restaurant)
      this.notFound('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.');
    return restaurant!.currencyCode;
  }

  private restaurantDayRange(date: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) {
      throw new BadRequestException({
        code: 'INVALID_ORDER_DATE',
        message: 'date debe tener el formato YYYY-MM-DD.',
      });
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new BadRequestException({
        code: 'INVALID_ORDER_DATE',
        message: 'date debe ser una fecha válida.',
      });
    }
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    return {
      date,
      nextDate: next.toISOString().slice(0, 10),
    };
  }

  private async pickupOrderMetrics(restaurantId: string) {
    const row = await this.ds
      .getRepository(Order)
      .createQueryBuilder('order')
      .innerJoin(Account, 'account', 'account.id=order.accountId')
      .select(
        'COUNT(order.id) FILTER (WHERE account.serviceType = :takeaway)',
        'takeaway',
      )
      .addSelect(
        'COUNT(order.id) FILTER (WHERE account.serviceType = :delivery)',
        'delivery',
      )
      .addSelect(
        'COUNT(order.id) FILTER (WHERE order.kitchenStatus = :preparing)',
        'preparing',
      )
      .where('order.restaurantId=:restaurantId', { restaurantId })
      .andWhere('account.status=:accountStatus', {
        accountStatus: AccountStatus.OPEN,
      })
      .andWhere('account.serviceType IN (:...serviceTypes)', {
        serviceTypes: [
          AccountServiceType.TAKEAWAY,
          AccountServiceType.DELIVERY,
        ],
      })
      .setParameters({
        takeaway: AccountServiceType.TAKEAWAY,
        delivery: AccountServiceType.DELIVERY,
        preparing: OrderKitchenStatus.PREPARING,
      })
      .getRawOne<{
        takeaway: string;
        delivery: string;
        preparing: string;
      }>();

    return {
      takeaway: Number(row?.takeaway ?? 0),
      delivery: Number(row?.delivery ?? 0),
      preparing: Number(row?.preparing ?? 0),
    };
  }

  private async kitchenOrderResponses(orders: Order[], accountId?: string) {
    if (!orders.length) return [];
    const orderIds = orders.map((order) => order.id);
    const accountIds = [...new Set(orders.map((order) => order.accountId))];
    const [accounts, items, accountLocations] = await Promise.all([
      this.ds.getRepository(Account).find({ where: { id: In(accountIds) } }),
      this.ds
        .getRepository(OrderItem)
        .find({ where: { orderId: In(orderIds) } }),
      this.ds
        .getRepository(AccountLocation)
        .find({ where: { accountId: In(accountIds) } }),
    ]);
    const tableIds = [
      ...new Set(
        accountLocations
          .map((location) => location.serviceLocationId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const seatIds = [
      ...new Set(
        accountLocations
          .map((location) => location.barSeatId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const [tables, seats] = await Promise.all([
      tableIds.length
        ? this.ds.getRepository(ServiceLocation).find({
            where: { id: In(tableIds), type: ServiceLocationType.TABLE },
          })
        : [],
      seatIds.length
        ? this.ds.getRepository(BarSeat).find({ where: { id: In(seatIds) } })
        : [],
    ]);
    const bars = seats.length
      ? await this.ds.getRepository(ServiceLocation).find({
          where: { id: In(seats.map((seat) => seat.barId)) },
        })
      : [];
    const accountsById = new Map(
      accounts.map((account) => [account.id, account]),
    );
    const itemsByOrder = new Map<string, OrderItem[]>();
    for (const item of items) {
      if (accountId && item.accountId !== accountId) continue;
      const current = itemsByOrder.get(item.orderId) ?? [];
      current.push(item);
      itemsByOrder.set(item.orderId, current);
    }
    const locationsByAccount = new Map<string, AccountLocation[]>();
    for (const location of accountLocations) {
      const current = locationsByAccount.get(location.accountId) ?? [];
      current.push(location);
      locationsByAccount.set(location.accountId, current);
    }
    const tablesById = new Map(tables.map((table) => [table.id, table]));
    const seatsById = new Map(seats.map((seat) => [seat.id, seat]));
    const barsById = new Map(bars.map((bar) => [bar.id, bar]));
    return orders.map((order) => {
      const account = accountsById.get(order.accountId)!;
      const locations = locationsByAccount.get(account.id) ?? [];
      const tableLocations = locations
        .map((location) =>
          location.serviceLocationId
            ? tablesById.get(location.serviceLocationId)
            : undefined,
        )
        .filter((table): table is ServiceLocation => Boolean(table))
        .sort(
          (left, right) =>
            left.name.localeCompare(right.name) ||
            left.id.localeCompare(right.id),
        );
      const barLocation = locations
        .map((location) =>
          location.barSeatId ? seatsById.get(location.barSeatId) : undefined,
        )
        .find((seat): seat is BarSeat => Boolean(seat));
      return {
        id: order.id,
        accountId: account.id,
        accountStatus: account.status,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        kitchenStatus: order.kitchenStatus,
        notes: order.notes ?? null,
        serviceType: account.serviceType,
        customerReference:
          account.customerReference ?? account.contactName ?? null,
        items: (itemsByOrder.get(order.id) ?? []).map((item) => ({
          id: item.id,
          productId: item.productId,
          productName: item.productName,
          unitPriceMinor: item.unitPriceMinor,
          currencyCode: item.currencyCode,
          quantity: item.quantity,
          notes: item.notes ?? null,
          createdAt: item.createdAt,
        })),
        tables: tableLocations.map((table) => ({
          id: table.id,
          name: table.name,
        })),
        barSeat: barLocation
          ? {
              id: barLocation.id,
              seatNumber: barLocation.seatNumber,
              bar: barsById.get(barLocation.barId)
                ? {
                    id: barLocation.barId,
                    name: barsById.get(barLocation.barId)!.name,
                  }
                : null,
            }
          : null,
      };
    });
  }

  private async paginate(qb: any, q: any, columns: Record<string, string>) {
    if (q.status) qb.andWhere('account.status=:status', { status: q.status });
    if (q.serviceType)
      qb.andWhere('account.serviceType=:serviceType', {
        serviceType: q.serviceType,
      });
    if (q.kitchenStatus)
      qb.andWhere('order.kitchenStatus=:kitchenStatus', {
        kitchenStatus: q.kitchenStatus,
      });
    const page = q.page ?? 1,
      limit = q.limit ?? 20;
    const [data, total] = await qb
      .orderBy(
        columns[q.sortBy ?? 'createdAt'],
        q.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy(qb.alias + '.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const totalPages = Math.ceil(total / limit);
    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  private notFound(code: string, message: string): never {
    throw new NotFoundException({ code, message });
  }
}
