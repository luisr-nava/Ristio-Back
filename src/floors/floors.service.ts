import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { BarSeat } from '../service-locations/entities/bar-seat.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import { TableGroupLocation } from '../table-groups/entities/table-group-location.entity.js';
import { TableGroup } from '../table-groups/entities/table-group.entity.js';
import {
  Account,
  AccountStatus,
  WaiterCallStatus,
} from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Order, OrderKitchenStatus } from '../orders/entities/order.entity.js';
import {
  Reservation,
  ReservationStatus,
} from '../reservations/entities/reservation.entity.js';
import { ReservationLocation } from '../reservations/entities/reservation-location.entity.js';
import {
  CreateFloorDto,
  ListFloorsDto,
  UpdateFloorDto,
} from './dto/floor.dto.js';
import { Floor } from './entities/floor.entity.js';

@Injectable()
export class FloorsService {
  constructor(
    @InjectRepository(Floor) private floors: Repository<Floor>,
    private ds: DataSource,
  ) {}

  private norm(n: string) {
    return n
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('es');
  }

  async ensureDefault(manager: EntityManager, restaurantId: string) {
    await manager
      .getRepository(Floor)
      .createQueryBuilder()
      .insert()
      .into(Floor)
      .values({
        restaurantId,
        name: 'Salón principal',
        normalizedName: this.norm('Salón principal'),
        width: 1200,
        height: 800,
        sortOrder: 0,
        isDefault: true,
      })
      .orIgnore()
      .execute();
  }

  async create(restaurantId: string, d: CreateFloorDto) {
    try {
      return await this.ds.transaction(async (m) => {
        await m.getRepository(Restaurant).findOne({
          where: { id: restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        await this.ensureDefault(m, restaurantId);

        const repo = m.getRepository(Floor);
        const last = await repo
          .createQueryBuilder('floor')
          .where('floor.restaurantId=:restaurantId', { restaurantId })
          .andWhere('floor.deletedAt IS NULL')
          .orderBy('floor.sortOrder', 'DESC')
          .getOne();

        return repo.save(
          repo.create({
            restaurantId,
            name: d.name.trim(),
            normalizedName: this.norm(d.name),
            width: d.width,
            height: d.height,
            sortOrder: (last?.sortOrder ?? -1) + 1,
            isDefault: false,
          }),
        );
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictException({
          code: 'FLOOR_ALREADY_EXISTS',
          message: 'Ya existe un piso activo con ese nombre.',
        });
      }

      throw e;
    }
  }

  async list(restaurantId: string, q: ListFloorsDto) {
    await this.ds.transaction(async (m) => {
      const r = await m.getRepository(Restaurant).findOne({
        where: { id: restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (r) await this.ensureDefault(m, restaurantId);
    });

    const p = q.page ?? 1;
    const l = q.limit ?? 20;
    const cols = {
      sortOrder: 'floor.sortOrder',
      name: 'floor.normalizedName',
      createdAt: 'floor.createdAt',
    } as const;

    const qb = this.floors
      .createQueryBuilder('floor')
      .where('floor.restaurantId=:restaurantId', { restaurantId });

    if (q.status === 'archived') {
      qb.andWhere('floor.deletedAt IS NOT NULL');
    } else if (q.status !== 'all') {
      qb.andWhere('floor.deletedAt IS NULL');
    }

    const [x, total] = await qb
      .orderBy(
        cols[(q.sortBy ?? 'sortOrder') as keyof typeof cols],
        q.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy('floor.id', 'ASC')
      .skip((p - 1) * l)
      .take(l)
      .getManyAndCount();

    const totalPages = Math.ceil(total / l);

    return {
      data: x.map((f) => ({
        id: f.id,
        name: f.name,
        width: f.width,
        height: f.height,
        sortOrder: f.sortOrder,
        isDefault: f.isDefault,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      })),
      meta: {
        page: p,
        limit: l,
        total,
        totalPages,
        hasNextPage: p < totalPages,
        hasPreviousPage: p > 1,
      },
    };
  }

  async getById(restaurantId: string, id: string) {
    const floor = await this.floors.findOne({
      where: { id, restaurantId, deletedAt: IsNull() },
    });

    if (!floor) {
      throw new NotFoundException({
        code: 'FLOOR_NOT_FOUND',
        message: 'Piso no encontrado.',
      });
    }

    const locations = await this.ds
      .getRepository(ServiceLocation)
      .createQueryBuilder('location')
      .where('location.floorId = :floorId', { floorId: floor.id })
      .andWhere('location.restaurantId = :restaurantId', { restaurantId })
      .andWhere('location.deletedAt IS NULL')
      .orderBy('location.name', 'ASC')
      .addOrderBy('location.id', 'ASC')
      .getMany();

    const barIds = locations
      .filter((location) => location.type === ServiceLocationType.BAR)
      .map((location) => location.id);

    const barSeats = barIds.length
      ? await this.ds.getRepository(BarSeat).find({
          where: { barId: In(barIds), deletedAt: IsNull() },
          order: { barId: 'ASC', seatNumber: 'ASC', id: 'ASC' },
        })
      : [];

    const seatsByBar = new Map<string, BarSeat[]>();

    for (const seat of barSeats) {
      const seats = seatsByBar.get(seat.barId) ?? [];
      seats.push(seat);
      seatsByBar.set(seat.barId, seats);
    }

    const locationIds = locations.length
      ? locations.map((location) => location.id)
      : ['00000000-0000-0000-0000-000000000000'];

    const seatIds = barSeats.length
      ? barSeats.map((seat) => seat.id)
      : ['00000000-0000-0000-0000-000000000000'];

    const openAccountRows = await this.ds
      .getRepository(AccountLocation)
      .createQueryBuilder('accountLocation')
      .innerJoin(Account, 'account', 'account.id = accountLocation.accountId')
      .select('accountLocation.serviceLocationId', 'serviceLocationId')
      .addSelect('accountLocation.barSeatId', 'barSeatId')
      .addSelect('account.id', 'accountId')
      .where('account.restaurantId = :restaurantId', { restaurantId })
      .andWhere('account.status = :status', { status: AccountStatus.OPEN })
      .andWhere(
        '(accountLocation.serviceLocationId IN (:...locationIds) OR accountLocation.barSeatId IN (:...seatIds))',
        {
          locationIds,
          seatIds,
        },
      )
      .distinct(true)
      .getRawMany<{
        serviceLocationId: string | null;
        barSeatId: string | null;
        accountId: string;
      }>();

    const openAccountIdsByLocation = new Map<string, Set<string>>();
    const openAccountIdsBySeat = new Map<string, Set<string>>();

    for (const row of openAccountRows) {
      if (row.serviceLocationId) {
        const accountIds =
          openAccountIdsByLocation.get(row.serviceLocationId) ?? new Set();

        accountIds.add(row.accountId);
        openAccountIdsByLocation.set(row.serviceLocationId, accountIds);
      }

      if (row.barSeatId) {
        const accountIds = openAccountIdsBySeat.get(row.barSeatId) ?? new Set();

        accountIds.add(row.accountId);
        openAccountIdsBySeat.set(row.barSeatId, accountIds);
      }
    }

    const openAccountIdsByBar = new Map<string, Set<string>>();

    for (const seat of barSeats) {
      const seatAccountIds = openAccountIdsBySeat.get(seat.id);

      if (!seatAccountIds?.size) continue;

      const barAccountIds = openAccountIdsByBar.get(seat.barId) ?? new Set();

      for (const accountId of seatAccountIds) {
        barAccountIds.add(accountId);
      }

      openAccountIdsByBar.set(seat.barId, barAccountIds);
    }

    const toOpenAccountReferences = (accountIds?: Set<string>) =>
      [...(accountIds ?? [])].sort().map((accountId) => ({ id: accountId }));

    const occupancyRows = await this.ds
      .getRepository(AccountLocation)
      .createQueryBuilder('accountLocation')
      .innerJoin(Account, 'account', 'account.id = accountLocation.accountId')
      .select('accountLocation.serviceLocationId', 'serviceLocationId')
      .addSelect('accountLocation.barSeatId', 'barSeatId')
      .addSelect('COUNT(accountLocation.id)', 'count')
      .addSelect(
        'COUNT(CASE WHEN account.waiterCallStatus = :pendingWaiterCallStatus THEN accountLocation.id END)',
        'pendingWaiterCallsCount',
      )
      .where('account.status = :status', { status: AccountStatus.OPEN })
      .setParameter('pendingWaiterCallStatus', WaiterCallStatus.PENDING)
      .andWhere(
        '(accountLocation.serviceLocationId IN (:...locationIds) OR accountLocation.barSeatId IN (:...seatIds))',
        {
          locationIds,
          seatIds,
        },
      )
      .groupBy('accountLocation.serviceLocationId')
      .addGroupBy('accountLocation.barSeatId')
      .getRawMany<{
        serviceLocationId: string | null;
        barSeatId: string | null;
        count: string;
        pendingWaiterCallsCount: string;
      }>();

    const openAccountsByLocation = new Map<string, number>();
    const openAccountsBySeat = new Map<string, number>();
    const pendingWaiterCallsByLocation = new Map<string, number>();

    for (const row of occupancyRows) {
      if (row.serviceLocationId) {
        openAccountsByLocation.set(row.serviceLocationId, Number(row.count));
        pendingWaiterCallsByLocation.set(
          row.serviceLocationId,
          Number(row.pendingWaiterCallsCount),
        );
      }

      if (row.barSeatId) {
        openAccountsBySeat.set(row.barSeatId, Number(row.count));
      }
    }

    const kitchenRows = await this.ds
      .getRepository(Order)
      .createQueryBuilder('order')
      .innerJoin(Account, 'account', 'account.id = order.accountId')
      .innerJoin(
        AccountLocation,
        'accountLocation',
        'accountLocation.accountId = account.id',
      )
      .select('accountLocation.serviceLocationId', 'serviceLocationId')
      .addSelect('accountLocation.barSeatId', 'barSeatId')
      .addSelect('order.kitchenStatus', 'kitchenStatus')
      .addSelect('COUNT(DISTINCT order.id)', 'count')
      .where('order.restaurantId = :restaurantId', { restaurantId })
      .andWhere('account.status = :status', { status: AccountStatus.OPEN })
      .andWhere(
        '(accountLocation.serviceLocationId IN (:...locationIds) OR accountLocation.barSeatId IN (:...seatIds))',
        {
          locationIds,
          seatIds,
        },
      )
      .groupBy('accountLocation.serviceLocationId')
      .addGroupBy('accountLocation.barSeatId')
      .addGroupBy('order.kitchenStatus')
      .getRawMany<{
        serviceLocationId: string | null;
        barSeatId: string | null;
        kitchenStatus: OrderKitchenStatus;
        count: string;
      }>();

    const emptyKitchenStatusCounts = () => ({
      [OrderKitchenStatus.UNCONFIRMED]: 0,
      [OrderKitchenStatus.PREPARING]: 0,
      [OrderKitchenStatus.READY]: 0,
    });

    const kitchenStatusByLocation = new Map<
      string,
      Record<OrderKitchenStatus, number>
    >();

    const kitchenStatusBySeat = new Map<
      string,
      Record<OrderKitchenStatus, number>
    >();

    for (const row of kitchenRows) {
      const target = row.serviceLocationId
        ? kitchenStatusByLocation
        : row.barSeatId
          ? kitchenStatusBySeat
          : null;

      const targetId = row.serviceLocationId ?? row.barSeatId;

      if (!target || !targetId) continue;

      const counts = target.get(targetId) ?? emptyKitchenStatusCounts();
      counts[row.kitchenStatus] = Number(row.count);
      target.set(targetId, counts);
    }

    const tableIds = locations
      .filter((location) => location.type === ServiceLocationType.TABLE)
      .map((location) => location.id);

    const upcomingReservationLocations = tableIds.length
      ? await this.ds
          .getRepository(ReservationLocation)
          .createQueryBuilder('reservationLocation')
          .innerJoinAndSelect('reservationLocation.reservation', 'reservation')
          .where('reservationLocation.serviceLocationId IN (:...tableIds)', {
            tableIds,
          })
          .andWhere('reservation.restaurantId = :restaurantId', {
            restaurantId,
          })
          .andWhere('reservation.status = :status', {
            status: ReservationStatus.CONFIRMED,
          })
          .andWhere('reservation.deletedAt IS NULL')
          .andWhere('reservation.endAt > :now', { now: new Date() })
          .orderBy('reservation.startAt', 'ASC')
          .addOrderBy('reservation.id', 'ASC')
          .getMany()
      : [];

    const upcomingReservationsByTable = new Map<string, Reservation[]>();

    for (const assignment of upcomingReservationLocations) {
      const reservation = assignment.reservation;
      const reservations =
        upcomingReservationsByTable.get(assignment.serviceLocationId) ?? [];
      reservations.push(reservation);
      upcomingReservationsByTable.set(
        assignment.serviceLocationId,
        reservations,
      );
    }

    const groups = await this.ds.getRepository(TableGroup).find({
      where: {
        restaurantId,
        floorId: floor.id,
        dissolvedAt: IsNull(),
      },
      order: { createdAt: 'ASC', id: 'ASC' },
    });

    const memberships = groups.length
      ? await this.ds.getRepository(TableGroupLocation).find({
          where: {
            groupId: In(groups.map((group) => group.id)),
            releasedAt: IsNull(),
          },
          order: { groupId: 'ASC', serviceLocationId: 'ASC' },
        })
      : [];

    const capacities = new Map(
      locations.map((location) => [location.id, location.capacity]),
    );

    const locationIdsByGroup = new Map<string, string[]>();

    for (const membership of memberships) {
      if (!capacities.has(membership.serviceLocationId)) continue;

      const locationIds = locationIdsByGroup.get(membership.groupId) ?? [];
      locationIds.push(membership.serviceLocationId);
      locationIdsByGroup.set(membership.groupId, locationIds);
    }

    return {
      id: floor.id,
      name: floor.name,
      width: floor.width,
      height: floor.height,
      sortOrder: floor.sortOrder,
      isDefault: floor.isDefault,
      createdAt: floor.createdAt,
      updatedAt: floor.updatedAt,
      locations: locations.map((location) => {
        const seats = seatsByBar.get(location.id) ?? [];
        const openAccountsCount =
          location.type === ServiceLocationType.BAR
            ? (openAccountIdsByBar.get(location.id)?.size ?? 0)
            : (openAccountsByLocation.get(location.id) ?? 0);

        const response = {
          id: location.id,
          floorId: location.floorId,
          name: location.name,
          type: location.type,
          capacity:
            location.type === ServiceLocationType.BAR
              ? seats.length
              : location.capacity,
          shape: location.shape,
          positionX: location.positionX,
          positionY: location.positionY,
          width: location.width,
          height: location.height,
          rotation: location.rotation,
          assignedWaiterId: location.assignedWaiterId ?? null,
          qrToken: location.qrToken ?? null,
          isEnabled: location.isEnabled,
          occupancyStatus: openAccountsCount > 0 ? 'OCCUPIED' : 'AVAILABLE',
          openAccountsCount,
          createdAt: location.createdAt,
          updatedAt: location.updatedAt,
        };

        if (location.type !== ServiceLocationType.BAR) {
          return {
            ...response,
            openAccounts: toOpenAccountReferences(
              openAccountIdsByLocation.get(location.id),
            ),
            pendingWaiterCallsCount:
              pendingWaiterCallsByLocation.get(location.id) ?? 0,
            kitchenStatusCounts:
              kitchenStatusByLocation.get(location.id) ??
              emptyKitchenStatusCounts(),
            upcomingReservations: (
              upcomingReservationsByTable.get(location.id) ?? []
            ).map((reservation) => ({
              id: reservation.id,
              customerName: reservation.customerName,
              partySize: reservation.partySize,
              startAt: reservation.startAt,
              endAt: reservation.endAt,
            })),
          };
        }

        return {
          ...response,
          seats: seats.map((seat) => ({
            id: seat.id,
            seatNumber: seat.seatNumber,
            isEnabled: seat.isEnabled,
            occupancyStatus:
              (openAccountsBySeat.get(seat.id) ?? 0) > 0
                ? 'OCCUPIED'
                : 'AVAILABLE',
            openAccounts: toOpenAccountReferences(
              openAccountIdsBySeat.get(seat.id),
            ),
            kitchenStatusCounts:
              kitchenStatusBySeat.get(seat.id) ?? emptyKitchenStatusCounts(),
            createdAt: seat.createdAt,
            updatedAt: seat.updatedAt,
          })),
        };
      }),
      tableGroups: groups.map((group) => {
        const locationIds = (locationIdsByGroup.get(group.id) ?? []).sort();

        return {
          id: group.id,
          floorId: group.floorId,
          capacity: locationIds.reduce(
            (total, locationId) => total + (capacities.get(locationId) ?? 0),
            0,
          ),
          locationIds,
          createdAt: group.createdAt,
        };
      }),
    };
  }

  async update(restaurantId: string, id: string, dto: UpdateFloorDto) {
    try {
      const floor = await this.ds.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!floor) {
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });
        }

        if (floor.deletedAt) {
          throw new ConflictException({
            code: 'FLOOR_ARCHIVED',
            message: 'El piso está archivado.',
          });
        }

        if (dto.name !== undefined) {
          floor.name = dto.name.trim();
          floor.normalizedName = this.norm(dto.name);
        }

        if (dto.width !== undefined) floor.width = dto.width;
        if (dto.height !== undefined) floor.height = dto.height;

        return manager.getRepository(Floor).save(floor);
      });

      return {
        id: floor.id,
        name: floor.name,
        width: floor.width,
        height: floor.height,
        sortOrder: floor.sortOrder,
        isDefault: floor.isDefault,
        createdAt: floor.createdAt,
        updatedAt: floor.updatedAt,
      };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException({
          code: 'FLOOR_ALREADY_EXISTS',
          message: 'Ya existe un piso activo con ese nombre.',
        });
      }

      throw error;
    }
  }

  async remove(restaurantId: string, id: string, deletedBy: string) {
    const floor = await this.ds.transaction(async (manager) => {
      const floor = await manager.getRepository(Floor).findOne({
        where: { id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!floor) {
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
      }

      if (floor.deletedAt) {
        throw new ConflictException({
          code: 'FLOOR_ARCHIVED',
          message: 'El piso está archivado.',
        });
      }

      const locations = await manager.getRepository(ServiceLocation).count({
        where: { floorId: floor.id, restaurantId, deletedAt: IsNull() },
      });

      if (locations > 0) {
        throw new ConflictException({
          code: 'FLOOR_HAS_LOCATIONS',
          message: 'No podés eliminar un piso que contiene mesas o barras.',
        });
      }

      floor.deletedAt = new Date();
      floor.deletedBy = deletedBy;

      return manager.getRepository(Floor).save(floor);
    });

    return {
      id: floor.id,
      name: floor.name,
      width: floor.width,
      height: floor.height,
      sortOrder: floor.sortOrder,
      isDefault: floor.isDefault,
      createdAt: floor.createdAt,
      updatedAt: floor.updatedAt,
      deletedAt: floor.deletedAt,
      deletedBy: floor.deletedBy,
    };
  }

  async restore(restaurantId: string, id: string) {
    try {
      const floor = await this.ds.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!floor) {
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });
        }

        if (!floor.deletedAt) {
          throw new ConflictException({
            code: 'FLOOR_NOT_ARCHIVED',
            message: 'El piso no está archivado.',
          });
        }

        floor.deletedAt = null;
        floor.deletedBy = null;

        return manager.getRepository(Floor).save(floor);
      });

      return {
        id: floor.id,
        name: floor.name,
        width: floor.width,
        height: floor.height,
        sortOrder: floor.sortOrder,
        isDefault: floor.isDefault,
        createdAt: floor.createdAt,
        updatedAt: floor.updatedAt,
      };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException({
          code: 'FLOOR_RESTORE_CONFLICT',
          message: 'Ya existe un piso activo con ese nombre.',
        });
      }

      throw error;
    }
  }
}
