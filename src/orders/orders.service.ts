import {
  BadRequestException,
  ConflictException,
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
    return this.ds.transaction(async (m) =>
      this.createAccountInTransaction(m, restaurantId, openedBy, dto),
    );
  }

  async createOrder(
    restaurantId: string,
    createdBy: string,
    dto: CreateOrderDto,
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
    return this.paginate(
      this.ds
        .getRepository(Account)
        .createQueryBuilder('account')
        .where('account.restaurantId=:restaurantId', { restaurantId }),
      q,
      { createdAt: 'account.createdAt', closedAt: 'account.closedAt' },
    );
  }
  async listOrders(restaurantId: string, q: ListOrdersDto) {
    return this.paginate(
      this.ds
        .getRepository(Order)
        .createQueryBuilder('order')
        .where('order.restaurantId=:restaurantId', { restaurantId }),
      q,
      { createdAt: 'order.createdAt', updatedAt: 'order.updatedAt' },
    );
  }
  async getAccount(restaurantId: string, id: string) {
    const account = await this.ds
      .getRepository(Account)
      .findOneBy({ id, restaurantId });
    if (!account) this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
    const orders = await this.ds.getRepository(Order).find({
      where: { accountId: account!.id },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    const items = orders.length
      ? await this.ds
          .getRepository(OrderItem)
          .find({ where: { orderId: In(orders.map((o) => o.id)) } })
      : [];
    return {
      ...account,
      orders: orders.map((order) => ({
        ...order,
        items: items.filter((item) => item.orderId === order.id),
      })),
      totalMinor: items.reduce(
        (total, item) => total + item.unitPriceMinor * item.quantity,
        0,
      ),
    };
  }
  async getOrder(restaurantId: string, id: string) {
    const order = await this.ds
      .getRepository(Order)
      .findOneBy({ id, restaurantId });
    if (!order) this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
    return this.orderResponse(this.ds.manager, order!);
  }
  async updateAccount(
    restaurantId: string,
    id: string,
    closedBy: string,
    dto: UpdateAccountDto,
  ) {
    const account = await this.ds.transaction(async (m) => {
      const account = await m.getRepository(Account).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!account) this.notFound('ACCOUNT_NOT_FOUND', 'Cuenta no encontrada.');
      if (dto.status === AccountStatus.CLOSED) {
        if (account!.status === AccountStatus.CLOSED)
          throw new ConflictException({
            code: 'ACCOUNT_CLOSED',
            message: 'La cuenta ya está cerrada.',
          });
        account!.status = AccountStatus.CLOSED;
        account!.closedBy = closedBy;
        account!.closedAt = new Date();
      }
      return m.getRepository(Account).save(account!);
    });
    return account;
  }
  async updateOrder(restaurantId: string, id: string, dto: UpdateOrderDto) {
    const order = await this.ds.transaction(async (m) => {
      const order = await m.getRepository(Order).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) this.notFound('ORDER_NOT_FOUND', 'Comanda no encontrada.');
      if (dto.kitchenStatus) order!.kitchenStatus = dto.kitchenStatus;
      if (dto.notes !== undefined) order!.notes = dto.notes;
      return m.getRepository(Order).save(order!);
    });
    return this.orderResponse(this.ds.manager, order);
  }
  private async createAccountInTransaction(
    m: DataSource['manager'],
    restaurantId: string,
    openedBy: string,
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
  private async orderResponse(m: DataSource['manager'], order: Order) {
    const items = await m
      .getRepository(OrderItem)
      .find({ where: { orderId: order.id } });
    return {
      ...order,
      items,
      totalMinor: items.reduce(
        (total, item) => total + item.unitPriceMinor * item.quantity,
        0,
      ),
    };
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
