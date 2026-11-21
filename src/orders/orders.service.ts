import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { GuestIdempotencyOperation } from '../idempotency/entities/guest-idempotency-key.entity.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { Product } from '../menu/entities/product.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import { TableGroupLocation } from '../table-groups/entities/table-group-location.entity.js';
import { TableGroup } from '../table-groups/entities/table-group.entity.js';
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
  OrderAction,
  OrderFulfillmentStatus,
  UpdateAccountDto,
  UpdateOrderDto,
} from './dto/orders.dto.js';

@Injectable()
export class OrdersService {
  constructor(
    private readonly ds: DataSource,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  async createAccount(
    restaurantId: string,
    openedBy: string,
    dto: CreateAccountDto,
  ) {
    if (dto.serviceType !== AccountServiceType.DINE_IN) {
      throw new BadRequestException({
        code: 'ACCOUNT_SERVICE_TYPE_INVALID',
        message: 'Las cuentas sin salón se crean con la primera comanda.',
      });
    }

    const account = await this.ds.transaction((manager) =>
      this.createAccountInTransaction(manager, restaurantId, openedBy, dto),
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
    const account = await this.ds.transaction((manager) =>
      this.createGuestTableAccountInTransaction(
        manager,
        restaurantId,
        tableId,
        customerReference,
      ),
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
    const order = await this.ds.transaction((manager) =>
      this.createOrderInTransaction(
        manager,
        restaurantId,
        createdBy,
        dto,
        guestLocationId,
      ),
    );

    return this.orderResponse(this.ds.manager, order);
  }

  async createGuestOrder(
    restaurantId: string,
    accountId: string,
    dto: CreateOrderDto,
    guestLocationId: string,
    idempotencyKey?: string,
  ) {
    const order = await this.idempotencyService.execute(
      {
        operation: GuestIdempotencyOperation.ORDER,
        restaurantId,
        scopeId: accountId,
        key: idempotencyKey,
        payload: {
          notes: dto.notes ?? null,
          items: dto.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            notes: item.notes ?? null,
          })),
        },
      },
      (manager) =>
        this.createOrderInTransaction(
          manager,
          restaurantId,
          null,
          {
            accountId,
            items: dto.items,
            ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          },
          guestLocationId,
        ),
      (manager, orderId) =>
        manager.getRepository(Order).findOneBy({
          id: orderId,
          restaurantId,
          accountId,
        }),
    );

    return this.orderResponse(this.ds.manager, order, accountId);
  }

  async createGuestTableAccountInTransaction(
    manager: EntityManager,
    restaurantId: string,
    tableId: string,
    customerReference?: string,
  ) {
    return this.createAccountInTransaction(manager, restaurantId, null, {
      serviceType: AccountServiceType.DINE_IN,
      serviceLocationIds: [tableId],
      customerReference,
    });
  }

  private async createOrderInTransaction(
    manager: EntityManager,
    restaurantId: string,
    createdBy: string | null,
    dto: CreateOrderDto,
    guestLocationId?: string,
  ): Promise<Order> {
    if (!!dto.accountId === !!dto.account) {
      throw new BadRequestException({
        code: 'ORDER_ACCOUNT_REQUIRED',
        message: 'Debe indicar una cuenta existente o los datos para crearla.',
      });
    }

    let account: Account;

    if (dto.accountId) {
      account = (await manager.getRepository(Account).findOne({
        where: { id: dto.accountId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      })) as Account;

      if (!account) {
        this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
      }
    } else {
      if (dto.account!.serviceType === AccountServiceType.DINE_IN) {
        throw new BadRequestException({
          code: 'ORDER_ACCOUNT_REQUIRED',
          message: 'Las comandas de salón requieren una cuenta abierta.',
        });
      }

      account = await this.createAccountInTransaction(
        manager,
        restaurantId,
        createdBy,
        dto.account!,
      );
    }

    if (account.status !== AccountStatus.OPEN) {
      throw new ConflictException({
        code: 'ACCOUNT_CLOSED',
        message: 'La cuenta está cerrada.',
      });
    }

    if (
      guestLocationId &&
      (account.serviceType !== AccountServiceType.DINE_IN ||
        !(await manager.getRepository(AccountLocation).findOneBy({
          accountId: account.id,
          serviceLocationId: guestLocationId,
        })))
    ) {
      throw new ConflictException({
        code: 'GUEST_ACCOUNT_FORBIDDEN',
        message: 'La sesión no corresponde a esta cuenta.',
      });
    }

    const products = await manager.getRepository(Product).find({
      where: {
        id: In(dto.items.map((item) => item.productId)),
        restaurantId,
        deletedAt: IsNull(),
        isAvailable: true,
      },
    });

    if (
      products.length !== dto.items.length ||
      new Set(dto.items.map((item) => item.productId)).size !== dto.items.length
    ) {
      this.notFound(
        'PRODUCT_NOT_FOUND',
        'Uno o más productos no están disponibles.',
      );
    }

    const restaurant = await manager
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });

    const order = await manager.getRepository(Order).save({
      restaurantId,
      accountId: account.id,
      createdBy,
      notes: dto.notes ?? null,
      kitchenStatus: OrderKitchenStatus.UNCONFIRMED,
    });

    const productsById = new Map(
      products.map((product) => [product.id, product]),
    );

    await manager.getRepository(OrderItem).save(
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

    return order;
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

    if (accountId) {
      query.andWhere('order.accountId=:accountId', { accountId });
    }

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

    if (q.fulfillmentStatus) {
      query.andWhere('account.serviceType IN (:...fulfillmentServiceTypes)', {
        fulfillmentServiceTypes: [
          AccountServiceType.TAKEAWAY,
          AccountServiceType.DELIVERY,
        ],
      });
      query.andWhere(
        q.fulfillmentStatus === OrderFulfillmentStatus.PENDING
          ? 'order.fulfilledAt IS NULL'
          : 'order.fulfilledAt IS NOT NULL',
      );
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

      if (!restaurant) {
        this.notFound('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.');
      }

      const { date, nextDate } = this.restaurantDayRange(q.date);

      query
        .andWhere(
          'order.createdAt >= (CAST(:date AS date) AT TIME ZONE :timezone)',
        )
        .andWhere(
          'order.createdAt < (CAST(:nextDate AS date) AT TIME ZONE :timezone)',
        )
        .setParameters({
          date,
          nextDate,
          timezone: restaurant!.timezone,
        });
    }

    const result = await this.paginate(query, q, {
      createdAt: 'order.createdAt',
      updatedAt: 'order.updatedAt',
    });

    const data = await this.kitchenOrderResponses(result.data, accountId);

    if (!q.includeMetrics) {
      return { ...result, data };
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

    if (!account) {
      this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
    }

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

    if (!order) {
      this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
    }

    return this.orderResponse(this.ds.manager, order!, accountId);
  }

  async getOrderRealtimeSnapshot(restaurantId: string, id: string) {
    const order = await this.ds.getRepository(Order).findOneBy({
      id,
      restaurantId,
    });

    if (!order) {
      this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
    }

    const [snapshot] = await this.kitchenOrderResponses([order!]);

    return snapshot;
  }

  async getAccountFloorIds(restaurantId: string, accountId: string) {
    const accountLocations = await this.ds
      .getRepository(AccountLocation)
      .find({ where: { accountId } });
    const locationIds = accountLocations
      .map((location) => location.serviceLocationId)
      .filter((id): id is string => Boolean(id));
    const seatIds = accountLocations
      .map((location) => location.barSeatId)
      .filter((id): id is string => Boolean(id));

    if (!locationIds.length && !seatIds.length) {
      return [];
    }

    const [locations, seats] = await Promise.all([
      locationIds.length
        ? this.ds.getRepository(ServiceLocation).find({
            where: { id: In(locationIds), restaurantId },
          })
        : [],
      seatIds.length
        ? this.ds.getRepository(BarSeat).find({ where: { id: In(seatIds) } })
        : [],
    ]);

    const barIds = seats.map((seat) => seat.barId);
    const bars = barIds.length
      ? await this.ds.getRepository(ServiceLocation).find({
          where: { id: In(barIds), restaurantId },
        })
      : [];

    return [...new Set([
      ...locations.map((location) => location.floorId),
      ...bars.map((bar) => bar.floorId),
    ])];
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
    const dineInFloorId =
      !guest &&
      dto.status === AccountStatus.CLOSED &&
      dto.waiterCallStatus === undefined
        ? await this.findDineInAccountFloorId(restaurantId, id)
        : null;

    const account = await this.ds.transaction(async (manager) => {
      if (dineInFloorId) {
        return this.closeDineInAccountWithFloorSynchronization(
          manager,
          restaurantId,
          id,
          closedBy,
          dineInFloorId,
        );
      }

      const account = await manager.getRepository(Account).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!account) {
        this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
      }

      if (guest) {
        if (
          id !== guest.accountId ||
          account!.serviceType !== AccountServiceType.DINE_IN ||
          account!.status !== AccountStatus.OPEN ||
          !(await manager.getRepository(AccountLocation).findOneBy({
            accountId: account!.id,
            serviceLocationId: guest.serviceLocationId,
          }))
        ) {
          this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
        }

        if (
          dto.status !== undefined ||
          dto.waiterCallStatus !== WaiterCallStatus.PENDING ||
          Object.values(dto).filter((value) => value !== undefined).length !== 1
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

        return manager.getRepository(Account).save(account!);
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

        if (account!.serviceType !== AccountServiceType.DINE_IN) {
          throw new ConflictException({
            code: 'WAITER_CALL_UNAVAILABLE',
            message: 'La cuenta no corresponde a una atención en salón.',
          });
        }

        if (account!.status !== AccountStatus.OPEN) {
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta está cerrada.',
          });
        }

        if (account!.waiterCallStatus !== WaiterCallStatus.PENDING) {
          throw new ConflictException({
            code: 'WAITER_CALL_NOT_PENDING',
            message: 'No hay una llamada pendiente para atender.',
          });
        }

        account!.waiterCallStatus = WaiterCallStatus.ATTENDED;

        return manager.getRepository(Account).save(account!);
      }

      if (dto.status === AccountStatus.CLOSED) {
        if (account!.status === AccountStatus.CLOSED) {
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta ya está cerrada.',
          });
        }

        const consumption = await this.accountConsumption(
          manager,
          account!,
          await this.restaurantCurrency(manager, restaurantId),
        );

        account!.finalTotalMinor = consumption.totalMinor;
        account!.finalCurrencyCode = consumption.currencyCode;
        account!.status = AccountStatus.CLOSED;
        account!.closedBy = closedBy;
        account!.closedAt = new Date();
        account!.waiterCallStatus = WaiterCallStatus.NONE;
      }

      return manager.getRepository(Account).save(account!);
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
    const result = await this.ds.transaction(async (manager) => {
      const order = await manager.getRepository(Order).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!order) {
        this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
      }

      if (dto.action === OrderAction.FULFILL) {
        if (
          Object.values(dto).filter((value) => value !== undefined).length !== 1
        ) {
          throw new BadRequestException({
            code: 'ORDER_FULFILLMENT_ACTION_INVALID',
            message: 'La finalización no puede combinarse con otras acciones.',
          });
        }

        const account = await manager.getRepository(Account).findOneBy({
          id: order!.accountId,
          restaurantId,
        });

        if (!account) {
          this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
        }

        if (
          account!.serviceType !== AccountServiceType.TAKEAWAY &&
          account!.serviceType !== AccountServiceType.DELIVERY
        ) {
          throw new ConflictException({
            code: 'ORDER_FULFILLMENT_UNAVAILABLE',
            message: 'Solo se pueden finalizar pedidos Para llevar o Delivery.',
          });
        }

        if (order!.kitchenStatus !== OrderKitchenStatus.READY) {
          throw new ConflictException({
            code: 'ORDER_NOT_READY',
            message: 'La comanda debe estar lista para finalizarse.',
          });
        }

        if (order!.fulfilledAt) {
          return { order: order!, didChange: false };
        }

        order!.fulfilledAt = new Date();

        return {
          order: await manager.getRepository(Order).save(order!),
          didChange: true,
        };
      }

      if ((dto.itemIdsToAccountId?.length ?? 0) > 0 || dto.targetAccountId) {
        if (!dto.itemIdsToAccountId?.length || !dto.targetAccountId) {
          throw new BadRequestException({
            code: 'ORDER_ITEM_REASSIGNMENT_INVALID',
            message: 'Debe indicar consumos y cuenta destino.',
          });
        }

        const target = await manager.getRepository(Account).findOne({
          where: { id: dto.targetAccountId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });

        if (
          !target ||
          target.status !== AccountStatus.OPEN ||
          target.serviceType !== AccountServiceType.DINE_IN
        ) {
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta destino no está disponible.',
          });
        }

        const items = await manager.getRepository(OrderItem).find({
          where: { id: In(dto.itemIdsToAccountId), orderId: order!.id },
          lock: { mode: 'pessimistic_write' },
        });

        if (items.length !== dto.itemIdsToAccountId.length) {
          this.notFound('ORDER_ITEM_NOT_FOUND', 'Consumo no encontrado.');
        }

        const sourceIds = [...new Set(items.map((item) => item.accountId))];

        const sources = await manager.getRepository(Account).find({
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
        ) {
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta de origen no está disponible.',
          });
        }

        const locations = await manager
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
        ) {
          throw new ConflictException({
            code: 'ACCOUNT_LOCATION_MISMATCH',
            message: 'Las cuentas no pertenecen a la misma atención.',
          });
        }

        for (const item of items) {
          item.accountId = target.id;
        }

        await manager.getRepository(OrderItem).save(items);
      }

      if (dto.kitchenStatus) {
        order!.kitchenStatus = dto.kitchenStatus;
      }

      if (dto.notes !== undefined) {
        order!.notes = dto.notes;
      }

      return {
        order: await manager.getRepository(Order).save(order!),
        didChange: true,
      };
    });

    return {
      order: await this.orderResponse(this.ds.manager, result.order),
      didChange: result.didChange,
    };
  }

  private async createAccountInTransaction(
    manager: DataSource['manager'],
    restaurantId: string,
    openedBy: string | null,
    dto: CreateAccountDto,
  ) {
    if (
      dto.serviceType === AccountServiceType.DELIVERY &&
      (!dto.contactName || !dto.contactPhone || !dto.deliveryAddress)
    ) {
      throw new BadRequestException({
        code: 'DELIVERY_DETAILS_REQUIRED',
        message: 'Delivery requiere contacto y dirección.',
      });
    }

    const locationIds = dto.serviceLocationIds ?? [];
    let sharedLocations: ServiceLocation[] | null = null;

    if (
      dto.serviceType === AccountServiceType.DINE_IN &&
      locationIds.length > 1
    ) {
      if (dto.barSeatId) {
        throw new BadRequestException({
          code: 'ACCOUNT_SHARED_BAR_SEAT_FORBIDDEN',
          message:
            'Una cuenta compartida no puede combinar mesas con un asiento de barra.',
        });
      }

      if (new Set(locationIds).size !== locationIds.length) {
        throw new BadRequestException({
          code: 'ACCOUNT_SHARED_LOCATION_DUPLICATE',
          message:
            'Una cuenta compartida no puede incluir la misma mesa más de una vez.',
        });
      }

      const initialMemberships = await manager
        .getRepository(TableGroupLocation)
        .createQueryBuilder('membership')
        .innerJoin(
          TableGroup,
          'tableGroup',
          'tableGroup.id = membership.groupId',
        )
        .select('membership.serviceLocationId', 'serviceLocationId')
        .addSelect('membership.groupId', 'groupId')
        .addSelect('tableGroup.floorId', 'floorId')
        .where('membership.serviceLocationId IN (:...locationIds)', {
          locationIds,
        })
        .andWhere('membership.releasedAt IS NULL')
        .andWhere('tableGroup.restaurantId = :restaurantId', {
          restaurantId,
        })
        .andWhere('tableGroup.dissolvedAt IS NULL')
        .getRawMany<{
          serviceLocationId: string;
          groupId: string;
          floorId: string;
        }>();

      if (!initialMemberships.length) {
        throw new ConflictException({
          code: 'TABLE_GROUP_SHARED_ACCOUNT_GROUP_REQUIRED',
          message:
            'Las mesas deben pertenecer a una agrupación activa para compartir una cuenta.',
        });
      }

      const initialGroupIds = new Set(
        initialMemberships.map((membership) => membership.groupId),
      );

      if (initialGroupIds.size > 1) {
        throw new ConflictException({
          code: 'TABLE_GROUP_LOCATIONS_DIFFERENT_GROUPS',
          message:
            'Las mesas de una cuenta compartida deben pertenecer a la misma agrupación.',
        });
      }

      const initialGroupId = [...initialGroupIds][0];
      const initialFloorId = initialMemberships[0].floorId;

      const floor = await manager.getRepository(Floor).findOne({
        where: { id: initialFloorId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!floor || floor.deletedAt) {
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
      }

      const group = await manager.getRepository(TableGroup).findOne({
        where: {
          id: initialGroupId,
          restaurantId,
          floorId: floor.id,
        },
        lock: { mode: 'pessimistic_write' },
      });

      if (!group || group.dissolvedAt) {
        throw new ConflictException({
          code: 'TABLE_GROUP_NOT_ACTIVE',
          message:
            'La agrupación dejó de estar activa durante la creación de la cuenta.',
        });
      }

      const activeMemberships = await manager
        .getRepository(TableGroupLocation)
        .find({
          where: {
            groupId: group.id,
            releasedAt: IsNull(),
          },
          order: { serviceLocationId: 'ASC' },
        });

      if (activeMemberships.length < 2) {
        throw new ConflictException({
          code: 'INVALID_TABLE_GROUP_STATE',
          message: 'La agrupación debe contener al menos dos mesas activas.',
        });
      }

      const activeLocationIds = activeMemberships.map(
        (membership) => membership.serviceLocationId,
      );
      const requestedLocationIds = new Set(locationIds);

      const hasExactActiveMembers =
        requestedLocationIds.size === activeLocationIds.length &&
        activeLocationIds.every((locationId) =>
          requestedLocationIds.has(locationId),
        );

      if (!hasExactActiveMembers) {
        throw new ConflictException({
          code: 'TABLE_GROUP_MEMBERS_INCOMPLETE',
          message:
            'La cuenta compartida debe incluir exactamente todas las mesas activas de la agrupación.',
        });
      }

      sharedLocations = [];

      for (const locationId of [...locationIds].sort()) {
        const location = await manager.getRepository(ServiceLocation).findOne({
          where: {
            id: locationId,
            restaurantId,
          },
          lock: { mode: 'pessimistic_write' },
        });

        if (!location) {
          this.notFound('SERVICE_LOCATION_NOT_FOUND', 'Mesa no disponible.');
        }

        if (location!.floorId !== floor.id) {
          throw new ConflictException({
            code: 'TABLE_GROUP_LOCATIONS_DIFFERENT_FLOORS',
            message:
              'Las mesas de una cuenta compartida deben pertenecer al mismo piso.',
          });
        }

        if (
          location!.type !== ServiceLocationType.TABLE ||
          location!.deletedAt ||
          !location!.isEnabled
        ) {
          throw new ConflictException({
            code: 'TABLE_GROUP_LOCATION_UNAVAILABLE',
            message:
              'Una de las mesas de la agrupación no está activa o habilitada.',
          });
        }

        sharedLocations.push(location!);
      }

      const existingSharedAccount = await manager
        .getRepository(AccountLocation)
        .createQueryBuilder('accountLocation')
        .innerJoin(Account, 'account', 'account.id = accountLocation.accountId')
        .select('accountLocation.accountId', 'accountId')
        .where('account.restaurantId = :restaurantId', { restaurantId })
        .andWhere('account.status = :accountStatus', {
          accountStatus: AccountStatus.OPEN,
        })
        .andWhere('account.serviceType = :serviceType', {
          serviceType: AccountServiceType.DINE_IN,
        })
        .andWhere('accountLocation.serviceLocationId IN (:...locationIds)', {
          locationIds: activeLocationIds,
        })
        .groupBy('accountLocation.accountId')
        .having(
          'COUNT(DISTINCT accountLocation.serviceLocationId) >= :minimumLocations',
          { minimumLocations: 2 },
        )
        .getRawOne<{ accountId: string }>();

      if (existingSharedAccount) {
        throw new ConflictException({
          code: 'TABLE_GROUP_SHARED_ACCOUNT_ALREADY_OPEN',
          message: 'La agrupación ya tiene una cuenta compartida abierta.',
        });
      }
    }

    const account = await manager.getRepository(Account).save({
      restaurantId,
      serviceType: dto.serviceType,
      openedBy,
      customerReference: dto.customerReference ?? null,
      contactName: dto.contactName ?? null,
      contactPhone: dto.contactPhone ?? null,
      deliveryAddress: dto.deliveryAddress ?? null,
    });

    if (dto.serviceType !== AccountServiceType.DINE_IN) {
      return account;
    }

    if (!locationIds.length && !dto.barSeatId) {
      throw new BadRequestException({
        code: 'ACCOUNT_LOCATION_REQUIRED',
        message: 'La cuenta de salón requiere una ubicación.',
      });
    }

    if (sharedLocations) {
      await manager.getRepository(AccountLocation).save(
        sharedLocations.map((location) => ({
          accountId: account.id,
          serviceLocationId: location.id,
        })),
      );

      return account;
    }

    const locations = locationIds.length
      ? await manager.getRepository(ServiceLocation).find({
          where: {
            id: In(locationIds),
            restaurantId,
            type: ServiceLocationType.TABLE,
            deletedAt: IsNull(),
            isEnabled: true,
          },
          lock: { mode: 'pessimistic_write' },
        })
      : [];

    if (locations.length !== locationIds.length) {
      this.notFound('SERVICE_LOCATION_NOT_FOUND', 'Mesa no disponible.');
    }

    if (dto.barSeatId) {
      const seat = await manager.getRepository(BarSeat).findOne({
        where: {
          id: dto.barSeatId,
          deletedAt: IsNull(),
          isEnabled: true,
        },
        lock: { mode: 'pessimistic_write' },
      });

      if (!seat) {
        this.notFound('BAR_SEAT_NOT_FOUND', 'Asiento no disponible.');
      }

      const occupied = await manager
        .getRepository(AccountLocation)
        .createQueryBuilder('location')
        .innerJoin(Account, 'account', 'account.id=location.accountId')
        .where('location.barSeatId=:seatId', { seatId: seat.id })
        .andWhere('account.status=:status', { status: AccountStatus.OPEN })
        .getExists();

      if (occupied) {
        throw new ConflictException({
          code: 'BAR_SEAT_OCCUPIED',
          message: 'El asiento ya está ocupado.',
        });
      }

      await manager
        .getRepository(AccountLocation)
        .save({ accountId: account.id, barSeatId: seat.id });
    }

    if (locations.length) {
      await manager.getRepository(AccountLocation).save(
        locations.map((location) => ({
          accountId: account.id,
          serviceLocationId: location.id,
        })),
      );
    }

    return account;
  }

  private async orderResponse(
    manager: DataSource['manager'],
    order: Order,
    accountId?: string,
  ) {
    const items = await manager.getRepository(OrderItem).find({
      where: {
        orderId: order.id,
        ...(accountId ? { accountId } : {}),
      },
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
    if (!accounts.length) {
      return [];
    }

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

    if (!restaurant) {
      this.notFound('RESTAURANT_NOT_FOUND', 'Restaurante no encontrado.');
    }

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
    if (!orders.length) {
      return [];
    }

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
      if (accountId && item.accountId !== accountId) {
        continue;
      }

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
        fulfilledAt: order.fulfilledAt ?? null,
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

  private async paginate(
    queryBuilder: any,
    query: any,
    columns: Record<string, string>,
  ) {
    if (query.status) {
      queryBuilder.andWhere('account.status=:status', { status: query.status });
    }

    if (query.serviceType) {
      queryBuilder.andWhere('account.serviceType=:serviceType', {
        serviceType: query.serviceType,
      });
    }

    if (query.kitchenStatus) {
      queryBuilder.andWhere('order.kitchenStatus=:kitchenStatus', {
        kitchenStatus: query.kitchenStatus,
      });
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const [data, total] = await queryBuilder
      .orderBy(
        columns[query.sortBy ?? 'createdAt'],
        query.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy(queryBuilder.alias + '.id', 'ASC')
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
  private async findSharedAccountGroupCandidate(
    restaurantId: string,
    accountId: string,
  ): Promise<{ groupId: string; floorId: string } | null> {
    const account = await this.ds.getRepository(Account).findOneBy({
      id: accountId,
      restaurantId,
      status: AccountStatus.OPEN,
      serviceType: AccountServiceType.DINE_IN,
    });

    if (!account) {
      return null;
    }

    const accountLocations = await this.ds.getRepository(AccountLocation).find({
      where: { accountId: account.id },
    });

    const tableLocationIds = accountLocations
      .map((location) => location.serviceLocationId)
      .filter(
        (serviceLocationId): serviceLocationId is string =>
          serviceLocationId !== null && serviceLocationId !== undefined,
      );

    if (
      accountLocations.length < 2 ||
      tableLocationIds.length !== accountLocations.length ||
      new Set(tableLocationIds).size !== tableLocationIds.length ||
      accountLocations.some(
        (location) =>
          location.barSeatId !== null && location.barSeatId !== undefined,
      )
    ) {
      return null;
    }

    const memberships = await this.ds
      .getRepository(TableGroupLocation)
      .createQueryBuilder('membership')
      .innerJoin(TableGroup, 'tableGroup', 'tableGroup.id = membership.groupId')
      .select('membership.serviceLocationId', 'serviceLocationId')
      .addSelect('membership.groupId', 'groupId')
      .addSelect('tableGroup.floorId', 'floorId')
      .where('membership.serviceLocationId IN (:...locationIds)', {
        locationIds: tableLocationIds,
      })
      .andWhere('membership.releasedAt IS NULL')
      .andWhere('tableGroup.restaurantId = :restaurantId', {
        restaurantId,
      })
      .andWhere('tableGroup.dissolvedAt IS NULL')
      .getRawMany<{
        serviceLocationId: string;
        groupId: string;
        floorId: string;
      }>();

    if (memberships.length !== tableLocationIds.length) {
      return null;
    }

    const groupIds = new Set(
      memberships.map((membership) => membership.groupId),
    );

    if (groupIds.size !== 1) {
      return null;
    }

    const groupId = [...groupIds][0];
    const floorId = memberships[0].floorId;

    const activeMemberships = await this.ds
      .getRepository(TableGroupLocation)
      .find({
        where: {
          groupId,
          releasedAt: IsNull(),
        },
      });

    const activeLocationIds = activeMemberships.map(
      (membership) => membership.serviceLocationId,
    );
    const accountLocationIdSet = new Set(tableLocationIds);

    const hasExactMembers =
      activeLocationIds.length >= 2 &&
      accountLocationIdSet.size === activeLocationIds.length &&
      activeLocationIds.every((locationId) =>
        accountLocationIdSet.has(locationId),
      );

    return hasExactMembers ? { groupId, floorId } : null;
  }

  private async findDineInAccountFloorId(
    restaurantId: string,
    accountId: string,
  ): Promise<string | null> {
    const account = await this.ds.getRepository(Account).findOneBy({
      id: accountId,
      restaurantId,
      status: AccountStatus.OPEN,
      serviceType: AccountServiceType.DINE_IN,
    });

    if (!account) {
      return null;
    }

    const accountLocations = await this.ds.getRepository(AccountLocation).find({
      where: { accountId: account.id },
    });

    if (
      !accountLocations.length ||
      accountLocations.some(
        (location) =>
          location.barSeatId !== null && location.barSeatId !== undefined,
      )
    ) {
      return null;
    }

    const locationIds = accountLocations
      .map((location) => location.serviceLocationId)
      .filter(
        (serviceLocationId): serviceLocationId is string =>
          serviceLocationId !== null && serviceLocationId !== undefined,
      );

    if (
      locationIds.length !== accountLocations.length ||
      new Set(locationIds).size !== locationIds.length
    ) {
      return null;
    }

    const locations = await this.ds.getRepository(ServiceLocation).find({
      where: {
        id: In(locationIds),
        restaurantId,
      },
    });

    if (locations.length !== locationIds.length) {
      return null;
    }

    const floorIds = new Set(locations.map((location) => location.floorId));

    return floorIds.size === 1 ? [...floorIds][0] : null;
  }

  private async closeDineInAccountWithFloorSynchronization(
    manager: DataSource['manager'],
    restaurantId: string,
    accountId: string,
    closedBy: string | null,
    floorId: string,
  ) {
    const floor = await manager.getRepository(Floor).findOne({
      where: {
        id: floorId,
        restaurantId,
      },
      lock: { mode: 'pessimistic_write' },
    });

    if (!floor || floor.deletedAt) {
      return this.closeAccountNormallyInTransaction(
        manager,
        restaurantId,
        accountId,
        closedBy,
      );
    }

    const sharedGroup = await this.findSharedAccountGroupUnderFloorLock(
      manager,
      restaurantId,
      accountId,
      floor.id,
    );

    if (!sharedGroup) {
      return this.closeAccountNormallyInTransaction(
        manager,
        restaurantId,
        accountId,
        closedBy,
      );
    }

    return this.closeSharedAccountAndDissolveGroupInTransaction(
      manager,
      restaurantId,
      accountId,
      closedBy,
      floor,
      sharedGroup,
    );
  }

  private async findSharedAccountGroupUnderFloorLock(
    manager: DataSource['manager'],
    restaurantId: string,
    accountId: string,
    floorId: string,
  ): Promise<TableGroup | null> {
    const accountLocations = await manager.getRepository(AccountLocation).find({
      where: { accountId },
    });

    const accountLocationIds = accountLocations
      .map((location) => location.serviceLocationId)
      .filter(
        (serviceLocationId): serviceLocationId is string =>
          serviceLocationId !== null && serviceLocationId !== undefined,
      );

    if (
      accountLocations.length < 2 ||
      accountLocationIds.length !== accountLocations.length ||
      new Set(accountLocationIds).size !== accountLocationIds.length ||
      accountLocations.some(
        (location) =>
          location.barSeatId !== null && location.barSeatId !== undefined,
      )
    ) {
      return null;
    }

    const memberships = await manager
      .getRepository(TableGroupLocation)
      .createQueryBuilder('membership')
      .innerJoin(TableGroup, 'tableGroup', 'tableGroup.id = membership.groupId')
      .select('membership.serviceLocationId', 'serviceLocationId')
      .addSelect('membership.groupId', 'groupId')
      .where('membership.serviceLocationId IN (:...locationIds)', {
        locationIds: accountLocationIds,
      })
      .andWhere('membership.releasedAt IS NULL')
      .andWhere('tableGroup.restaurantId = :restaurantId', {
        restaurantId,
      })
      .andWhere('tableGroup.floorId = :floorId', { floorId })
      .andWhere('tableGroup.dissolvedAt IS NULL')
      .getRawMany<{
        serviceLocationId: string;
        groupId: string;
      }>();

    if (memberships.length !== accountLocationIds.length) {
      return null;
    }

    const groupIds = new Set(
      memberships.map((membership) => membership.groupId),
    );

    if (groupIds.size !== 1) {
      return null;
    }

    const groupId = [...groupIds][0];

    const group = await manager.getRepository(TableGroup).findOne({
      where: {
        id: groupId,
        restaurantId,
        floorId,
      },
      lock: { mode: 'pessimistic_write' },
    });

    if (!group || group.dissolvedAt) {
      throw new ConflictException({
        code: 'TABLE_GROUP_SHARED_ACCOUNT_CHANGED',
        message:
          'La agrupación cambió mientras se intentaba cerrar la cuenta compartida.',
      });
    }

    const activeMemberships = await manager
      .getRepository(TableGroupLocation)
      .find({
        where: {
          groupId: group.id,
          releasedAt: IsNull(),
        },
        order: { serviceLocationId: 'ASC' },
      });

    const activeLocationIds = activeMemberships.map(
      (membership) => membership.serviceLocationId,
    );
    const accountLocationIdSet = new Set(accountLocationIds);

    const hasExactActiveMembers =
      activeLocationIds.length >= 2 &&
      accountLocationIdSet.size === activeLocationIds.length &&
      activeLocationIds.every((locationId) =>
        accountLocationIdSet.has(locationId),
      );

    if (!hasExactActiveMembers) {
      return null;
    }

    return group;
  }

  private async closeSharedAccountAndDissolveGroupInTransaction(
    manager: DataSource['manager'],
    restaurantId: string,
    accountId: string,
    closedBy: string | null,
    floor: Floor,
    group: TableGroup,
  ) {
    const activeMemberships = await manager
      .getRepository(TableGroupLocation)
      .find({
        where: {
          groupId: group.id,
          releasedAt: IsNull(),
        },
        order: { serviceLocationId: 'ASC' },
      });

    if (activeMemberships.length < 2) {
      throw new ConflictException({
        code: 'TABLE_GROUP_SHARED_ACCOUNT_CHANGED',
        message:
          'La agrupación cambió mientras se intentaba cerrar la cuenta compartida.',
      });
    }

    const activeLocationIds = activeMemberships.map(
      (membership) => membership.serviceLocationId,
    );

    for (const locationId of activeLocationIds) {
      const location = await manager.getRepository(ServiceLocation).findOne({
        where: {
          id: locationId,
          restaurantId,
          floorId: floor.id,
        },
        lock: { mode: 'pessimistic_write' },
      });

      if (
        !location ||
        location.type !== ServiceLocationType.TABLE ||
        location.deletedAt ||
        !location.isEnabled
      ) {
        throw new ConflictException({
          code: 'TABLE_GROUP_SHARED_ACCOUNT_CHANGED',
          message:
            'La agrupación cambió mientras se intentaba cerrar la cuenta compartida.',
        });
      }
    }

    const account = await manager.getRepository(Account).findOne({
      where: {
        id: accountId,
        restaurantId,
      },
      lock: { mode: 'pessimistic_write' },
    });

    if (!account) {
      this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
    }

    if (account!.status === AccountStatus.CLOSED) {
      throw new ConflictException({
        code: 'ACCOUNT_CLOSED',
        message: 'La cuenta ya está cerrada.',
      });
    }

    if (account!.serviceType !== AccountServiceType.DINE_IN) {
      throw new ConflictException({
        code: 'TABLE_GROUP_SHARED_ACCOUNT_CHANGED',
        message:
          'La agrupación cambió mientras se intentaba cerrar la cuenta compartida.',
      });
    }

    const accountLocations = await manager.getRepository(AccountLocation).find({
      where: { accountId: account!.id },
      lock: { mode: 'pessimistic_write' },
    });

    const accountLocationIds = accountLocations
      .map((location) => location.serviceLocationId)
      .filter(
        (serviceLocationId): serviceLocationId is string =>
          serviceLocationId !== null && serviceLocationId !== undefined,
      );

    const accountLocationIdSet = new Set(accountLocationIds);

    const hasExactActiveMembers =
      accountLocations.length === activeLocationIds.length &&
      accountLocationIds.length === activeLocationIds.length &&
      accountLocationIdSet.size === activeLocationIds.length &&
      accountLocations.every(
        (location) =>
          location.barSeatId === null || location.barSeatId === undefined,
      ) &&
      activeLocationIds.every((locationId) =>
        accountLocationIdSet.has(locationId),
      );

    if (!hasExactActiveMembers) {
      throw new ConflictException({
        code: 'TABLE_GROUP_SHARED_ACCOUNT_CHANGED',
        message:
          'La agrupación cambió mientras se intentaba cerrar la cuenta compartida.',
      });
    }

    const consumption = await this.accountConsumption(
      manager,
      account!,
      await this.restaurantCurrency(manager, restaurantId),
    );

    const closedAt = new Date();

    account!.finalTotalMinor = consumption.totalMinor;
    account!.finalCurrencyCode = consumption.currencyCode;
    account!.status = AccountStatus.CLOSED;
    account!.closedBy = closedBy;
    account!.closedAt = closedAt;
    account!.waiterCallStatus = WaiterCallStatus.NONE;

    await manager.getRepository(Account).save(account!);

    activeMemberships.forEach((membership) => {
      membership.releasedAt = closedAt;
    });

    await manager.getRepository(TableGroupLocation).save(activeMemberships);

    group.dissolvedAt = closedAt;
    group.dissolvedBy = closedBy;

    await manager.getRepository(TableGroup).save(group);

    return account!;
  }

  private async closeAccountNormallyInTransaction(
    manager: DataSource['manager'],
    restaurantId: string,
    accountId: string,
    closedBy: string | null,
  ) {
    const account = await manager.getRepository(Account).findOne({
      where: {
        id: accountId,
        restaurantId,
      },
      lock: { mode: 'pessimistic_write' },
    });

    if (!account) {
      this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
    }

    if (account!.status === AccountStatus.CLOSED) {
      throw new ConflictException({
        code: 'ACCOUNT_CLOSED',
        message: 'La cuenta ya está cerrada.',
      });
    }

    const consumption = await this.accountConsumption(
      manager,
      account!,
      await this.restaurantCurrency(manager, restaurantId),
    );

    account!.finalTotalMinor = consumption.totalMinor;
    account!.finalCurrencyCode = consumption.currencyCode;
    account!.status = AccountStatus.CLOSED;
    account!.closedBy = closedBy;
    account!.closedAt = new Date();
    account!.waiterCallStatus = WaiterCallStatus.NONE;

    return manager.getRepository(Account).save(account!);
  }
}
