import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { Floor } from '../floors/entities/floor.entity.js';
import {
  OPENING_HOUR_DAYS,
  type OpeningHourDay,
  type OpeningHours,
  Restaurant,
} from '../restaurants/entities/restaurant.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import {
  CreateReservationDto,
  GetReservationAvailabilityDto,
  ListReservationsDto,
  UpdateReservationDto,
} from './dto/reservations.dto.js';
import {
  CreateReservationShiftDto,
  UpdateReservationShiftDto,
} from './dto/reservation-shifts.dto.js';
import {
  Reservation,
  ReservationStatus,
} from './entities/reservation.entity.js';
import { ReservationLocation } from './entities/reservation-location.entity.js';

const BLOCKING_RESERVATION_STATUSES: readonly ReservationStatus[] = [
  ReservationStatus.PENDING,
  ReservationStatus.CONFIRMED,
  ReservationStatus.SEATED,
];

type TableRectangle = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type ReservationShift = {
  id: string;
  name: string;
  day: OpeningHourDay;
  start: string;
  end: string;
  isEnabled: boolean;
};

type LocalDateTime = {
  date: string;
  day: OpeningHourDay;
  minute: number;
};

const DAY_INDEX = new Map<OpeningHourDay, number>(
  OPENING_HOUR_DAYS.map((day, index) => [day, index]),
);

const WEEKDAY_TO_OPENING_HOUR_DAY: Record<string, OpeningHourDay> = {
  Monday: 'MONDAY',
  Tuesday: 'TUESDAY',
  Wednesday: 'WEDNESDAY',
  Thursday: 'THURSDAY',
  Friday: 'FRIDAY',
  Saturday: 'SATURDAY',
  Sunday: 'SUNDAY',
};

@Injectable()
export class ReservationsService {
  constructor(private readonly dataSource: DataSource) {}

  async listShifts(restaurantId: string) {
    const restaurant = await this.dataSource
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });
    if (!restaurant) this.restaurantNotFound();

    return {
      data: this.reservationShifts(restaurant!.openingHours),
      configurationActive: this.hasShiftConfiguration(restaurant!.openingHours),
    };
  }

  async createShift(restaurantId: string, dto: CreateReservationShiftDto) {
    return this.dataSource.transaction(async (manager) => {
      const restaurant = await this.lockRestaurant(
        manager,
        restaurantId,
        'pessimistic_write',
      );
      const shifts = this.reservationShifts(restaurant.openingHours);
      const shift: ReservationShift = {
        id: randomUUID(),
        name: dto.name.trim(),
        day: dto.day,
        start: dto.start,
        end: dto.end,
        isEnabled: dto.isEnabled ?? true,
      };

      this.assertShiftSetValid([...shifts, shift]);
      restaurant.openingHours = this.toOpeningHours([...shifts, shift]);
      await manager.getRepository(Restaurant).save(restaurant);
      return shift;
    });
  }

  async updateShift(
    restaurantId: string,
    shiftId: string,
    dto: UpdateReservationShiftDto,
  ) {
    if (!Object.keys(dto).length) {
      throw new BadRequestException({
        code: 'RESERVATION_SHIFT_UPDATE_EMPTY',
        message: 'Debés indicar al menos un campo para actualizar.',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const restaurant = await this.lockRestaurant(
        manager,
        restaurantId,
        'pessimistic_write',
      );
      const shifts = this.reservationShifts(restaurant.openingHours);
      const index = shifts.findIndex((shift) => shift.id === shiftId);
      if (index < 0) this.shiftNotFound();

      const current = shifts[index];
      const updated: ReservationShift = {
        id: current.id,
        name: dto.name === undefined ? current.name : dto.name.trim(),
        day: dto.day ?? current.day,
        start: dto.start ?? current.start,
        end: dto.end ?? current.end,
        isEnabled: dto.isEnabled ?? current.isEnabled,
      };
      const nextShifts = [...shifts];
      nextShifts[index] = updated;

      this.assertShiftSetValid(nextShifts);
      restaurant.openingHours = this.toOpeningHours(nextShifts);
      await manager.getRepository(Restaurant).save(restaurant);
      return updated;
    });
  }

  async removeShift(restaurantId: string, shiftId: string) {
    return this.dataSource.transaction(async (manager) => {
      const restaurant = await this.lockRestaurant(
        manager,
        restaurantId,
        'pessimistic_write',
      );
      const shifts = this.reservationShifts(restaurant.openingHours);
      const index = shifts.findIndex((shift) => shift.id === shiftId);
      if (index < 0) this.shiftNotFound();

      shifts.splice(index, 1);
      this.assertShiftSetValid(shifts);
      restaurant.openingHours = this.toOpeningHours(shifts);
      await manager.getRepository(Restaurant).save(restaurant);

      return { id: shiftId, deleted: true };
    });
  }

  async list(restaurantId: string, query: ListReservationsDto) {
    const restaurant = await this.dataSource
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });
    if (!restaurant) this.notFound();
    const range = this.calendarRange(query.from, query.to);
    const qb = this.dataSource
      .getRepository(Reservation)
      .createQueryBuilder('reservation')
      .innerJoinAndSelect('reservation.serviceLocation', 'serviceLocation')
      .where('reservation.restaurantId = :restaurantId', { restaurantId })
      .andWhere('reservation.deletedAt IS NULL');
    if (query.status)
      qb.andWhere('reservation.status = :status', { status: query.status });
    if (query.serviceLocationId) {
      qb.innerJoin(
        ReservationLocation,
        'filteredReservationLocation',
        'filteredReservationLocation.reservationId = reservation.id',
      ).andWhere(
        'filteredReservationLocation.serviceLocationId = :serviceLocationId',
        {
          serviceLocationId: query.serviceLocationId,
        },
      );
    }
    if (query.search) {
      qb.andWhere(
        "(LOWER(reservation.customerName) LIKE :search OR LOWER(COALESCE(reservation.customerPhone, '')) LIKE :search)",
        { search: `%${query.search.toLowerCase()}%` },
      );
    }
    if (range.from)
      qb.andWhere(
        'reservation.endAt > (CAST(:from AS date) AT TIME ZONE :timezone)',
        { from: range.from, timezone: restaurant!.timezone },
      );
    if (range.to)
      qb.andWhere(
        'reservation.startAt < (CAST(:to AS date) AT TIME ZONE :timezone)',
        { to: range.to, timezone: restaurant!.timezone },
      );
    const columns = {
      startAt: 'reservation.startAt',
      endAt: 'reservation.endAt',
      customerName: 'reservation.customerName',
      partySize: 'reservation.partySize',
      createdAt: 'reservation.createdAt',
      updatedAt: 'reservation.updatedAt',
    } as const;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [reservations, total] = await qb
      .orderBy(
        columns[query.sortBy ?? 'startAt'],
        query.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy('reservation.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const totalPages = Math.ceil(total / limit);

    const tablesByReservationId = await this.findTablesByReservationIds(
      this.dataSource.manager,
      reservations.map((reservation) => reservation.id),
    );

    return {
      data: reservations.map((reservation) =>
        this.response(
          reservation,
          tablesByReservationId.get(reservation.id) ?? [],
        ),
      ),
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

  async get(restaurantId: string, id: string) {
    const reservation = await this.dataSource
      .getRepository(Reservation)
      .findOne({
        where: { id, restaurantId, deletedAt: IsNull() },
        relations: {
          serviceLocation: true,
          locations: { serviceLocation: true },
        },
      });
    if (!reservation) this.notFound();
    return this.response(
      reservation!,
      reservation!.locations.map((location) => location.serviceLocation),
    );
  }

  async availability(
    restaurantId: string,
    query: GetReservationAvailabilityDto,
  ) {
    const startAt = this.instant(query.startAt, 'startAt');
    const endAt = this.instant(query.endAt, 'endAt');
    this.assertInterval(startAt, endAt);

    const restaurant = await this.dataSource
      .getRepository(Restaurant)
      .findOneBy({ id: restaurantId });
    if (!restaurant) this.restaurantNotFound();
    const reservationWindowOpen = this.isReservationWithinShift(
      restaurant!,
      startAt,
      endAt,
    );

    if (query.floorId) {
      await this.assertActiveFloor(restaurantId, query.floorId);
    }
    if (query.excludeReservationId) {
      const excludedReservation = await this.dataSource
        .getRepository(Reservation)
        .findOneBy({
          id: query.excludeReservationId,
          restaurantId,
          deletedAt: IsNull(),
        });
      if (!excludedReservation) this.notFound();
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const locationsQuery = this.dataSource
      .getRepository(ServiceLocation)
      .createQueryBuilder('serviceLocation')
      .innerJoinAndSelect('serviceLocation.floor', 'floor')
      .where('serviceLocation.restaurantId = :restaurantId', { restaurantId })
      .andWhere('serviceLocation.type = :type', {
        type: ServiceLocationType.TABLE,
      })
      .andWhere('serviceLocation.deletedAt IS NULL')
      .andWhere('floor.restaurantId = :restaurantId', { restaurantId })
      .andWhere('floor.deletedAt IS NULL');
    if (query.floorId) {
      locationsQuery.andWhere('serviceLocation.floorId = :floorId', {
        floorId: query.floorId,
      });
    }

    const [locations, total] = await locationsQuery
      .orderBy('floor.sortOrder', 'ASC')
      .addOrderBy('serviceLocation.name', 'ASC')
      .addOrderBy('serviceLocation.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const locationIds = locations.map((location) => location.id);
    const unavailableByReservation = new Set<string>();
    if (locationIds.length) {
      const conflicts = this.dataSource
        .getRepository(ReservationLocation)
        .createQueryBuilder('reservationLocation')
        .innerJoin(
          Reservation,
          'reservation',
          'reservation.id = reservationLocation.reservationId',
        )
        .select('reservationLocation.serviceLocationId', 'serviceLocationId')
        .where('reservation.restaurantId = :restaurantId', { restaurantId })
        .andWhere(
          'reservationLocation.serviceLocationId IN (:...locationIds)',
          {
            locationIds,
          },
        )
        .andWhere('reservation.status IN (:...statuses)', {
          statuses: BLOCKING_RESERVATION_STATUSES,
        })
        .andWhere('reservation.deletedAt IS NULL')
        .andWhere('reservation.startAt < :endAt', { endAt })
        .andWhere('reservation.endAt > :startAt', { startAt });
      if (query.excludeReservationId) {
        conflicts.andWhere('reservation.id != :excludeReservationId', {
          excludeReservationId: query.excludeReservationId,
        });
      }
      const conflictRows = await conflicts
        .groupBy('reservationLocation.serviceLocationId')
        .getRawMany<{ serviceLocationId: string }>();
      conflictRows.forEach(({ serviceLocationId }) =>
        unavailableByReservation.add(serviceLocationId),
      );
    }

    const totalPages = Math.ceil(total / limit);

    return {
      data: locations.map((location) => {
        const unavailableReason = this.availabilityUnavailableReason(
          location,
          query.partySize,
          unavailableByReservation,
          query.allowCombining ?? false,
          reservationWindowOpen,
        );

        return {
          id: location.id,
          name: location.name,
          floor: {
            id: location.floor.id,
            name: location.floor.name,
          },
          capacity: location.capacity,
          isAvailable: unavailableReason === null,
          unavailableReason,
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
      reservationWindow: {
        isOpen: reservationWindowOpen,
        unavailableReason: reservationWindowOpen
          ? null
          : 'RESERVATION_OUTSIDE_SHIFT',
      },
    };
  }

  async create(restaurantId: string, dto: CreateReservationDto) {
    return this.dataSource.transaction(async (manager) => {
      const startAt = this.instant(dto.startAt, 'startAt');
      const endAt = this.instant(dto.endAt, 'endAt');
      this.assertInterval(startAt, endAt);
      const restaurant = await this.lockRestaurant(manager, restaurantId);
      this.assertReservationWithinShift(restaurant, startAt, endAt);
      const selection = this.resolveCreateTableSelection(dto);
      const { tables } = await this.lockAvailableTables(
        manager,
        restaurantId,
        selection.locationIds,
      );
      this.assertTableSetGeometry(tables);
      this.assertPartySize(dto.partySize, tables);
      const status = dto.status ?? ReservationStatus.PENDING;
      if (this.blocksAvailability(status)) {
        await this.assertNoConflict(
          manager,
          restaurantId,
          selection.locationIds,
          startAt,
          endAt,
        );
      }
      const reservation = await manager.getRepository(Reservation).save({
        restaurantId,
        serviceLocationId: selection.primaryLocationId,
        customerName: dto.customerName.trim(),
        customerPhone: dto.customerPhone?.trim() || null,
        partySize: dto.partySize,
        startAt,
        endAt,
        status,
        notes: dto.notes?.trim() || null,
      });
      await this.replaceReservationLocations(
        manager,
        reservation.id,
        selection.locationIds,
      );
      reservation.serviceLocation = this.primaryTable(
        tables,
        selection.primaryLocationId,
      );
      return this.response(reservation, tables);
    });
  }

  async update(restaurantId: string, id: string, dto: UpdateReservationDto) {
    if (!Object.keys(dto).length) {
      throw new BadRequestException({
        code: 'RESERVATION_UPDATE_EMPTY',
        message: 'Debés indicar al menos un campo para actualizar.',
      });
    }
    return this.dataSource.transaction(async (manager) => {
      const reservation = await manager.getRepository(Reservation).findOne({
        where: { id, restaurantId, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!reservation) this.notFound();
      const restaurant = await this.lockRestaurant(manager, restaurantId);
      const currentLocationIds = await this.findReservationLocationIds(
        manager,
        reservation!.id,
        true,
      );
      const selection = this.resolveUpdateTableSelection(
        dto,
        reservation!.serviceLocationId,
        currentLocationIds,
      );
      const { tables } = await this.lockAvailableTables(
        manager,
        restaurantId,
        selection.locationIds,
      );
      const startAt =
        dto.startAt === undefined
          ? reservation!.startAt
          : this.instant(dto.startAt, 'startAt');
      const endAt =
        dto.endAt === undefined
          ? reservation!.endAt
          : this.instant(dto.endAt, 'endAt');
      this.assertInterval(startAt, endAt);
      if (
        dto.startAt !== undefined ||
        dto.endAt !== undefined ||
        (dto.status !== undefined && this.blocksAvailability(dto.status))
      ) {
        this.assertReservationWithinShift(restaurant, startAt, endAt);
      }
      const partySize = dto.partySize ?? reservation!.partySize;
      this.assertTableSetGeometry(tables);
      this.assertPartySize(partySize, tables);
      const status = dto.status ?? reservation!.status;
      if (dto.status !== undefined && dto.status !== reservation!.status) {
        this.assertStatusTransition(reservation!.status, dto.status);
      }
      if (this.blocksAvailability(status)) {
        await this.assertNoConflict(
          manager,
          restaurantId,
          selection.locationIds,
          startAt,
          endAt,
          reservation!.id,
        );
      }
      if (dto.customerName !== undefined)
        reservation!.customerName = dto.customerName.trim();
      if (dto.customerPhone !== undefined)
        reservation!.customerPhone = dto.customerPhone?.trim() || null;
      if (dto.notes !== undefined)
        reservation!.notes = dto.notes?.trim() || null;
      reservation!.serviceLocationId = selection.primaryLocationId;
      reservation!.partySize = partySize;
      reservation!.startAt = startAt;
      reservation!.endAt = endAt;
      reservation!.status = status;
      const saved = await manager.getRepository(Reservation).save(reservation!);
      if (this.hasTableSelection(dto)) {
        await this.replaceReservationLocations(
          manager,
          saved.id,
          selection.locationIds,
        );
      }
      saved.serviceLocation = this.primaryTable(
        tables,
        selection.primaryLocationId,
      );
      return this.response(saved, tables);
    });
  }

  async remove(restaurantId: string, id: string) {
    return this.dataSource.transaction(async (manager) => {
      const reservation = await manager.getRepository(Reservation).findOne({
        where: { id, restaurantId, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!reservation) this.notFound();
      reservation!.deletedAt = new Date();
      await manager.getRepository(Reservation).save(reservation!);
      return { id: reservation!.id, deletedAt: reservation!.deletedAt };
    });
  }

  private async lockAvailableTables(
    manager: EntityManager,
    restaurantId: string,
    locationIds: string[],
  ) {
    const candidateLocations = await manager
      .getRepository(ServiceLocation)
      .find({
        where: {
          id: In(locationIds),
          restaurantId,
        },
      });
    if (candidateLocations.length !== locationIds.length)
      this.tableUnavailable();

    const floorIds = new Set(
      candidateLocations.map((location) => location.floorId),
    );
    if (floorIds.size !== 1) {
      throw new BadRequestException({
        code: 'RESERVATION_TABLES_DIFFERENT_FLOORS',
        message: 'Todas las mesas deben pertenecer al mismo piso.',
      });
    }
    const [floorId] = floorIds;
    const floor = await manager.getRepository(Floor).findOne({
      where: { id: floorId, restaurantId, deletedAt: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!floor) this.tableUnavailable();

    const tables: ServiceLocation[] = [];
    for (const locationId of [...locationIds].sort()) {
      const table = await manager.getRepository(ServiceLocation).findOne({
        where: {
          id: locationId,
          restaurantId,
          floorId: floor.id,
          type: ServiceLocationType.TABLE,
          deletedAt: IsNull(),
          isEnabled: true,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!table) this.tableUnavailable();
      tables.push(table!);
    }

    return { floor, tables };
  }

  private async assertNoConflict(
    manager: EntityManager,
    restaurantId: string,
    serviceLocationIds: string[],
    startAt: Date,
    endAt: Date,
    excludedId?: string,
  ) {
    const qb = manager
      .getRepository(ReservationLocation)
      .createQueryBuilder('reservationLocation')
      .innerJoin(
        Reservation,
        'reservation',
        'reservation.id = reservationLocation.reservationId',
      )
      .where('reservation.restaurantId = :restaurantId', { restaurantId })
      .andWhere(
        'reservationLocation.serviceLocationId IN (:...serviceLocationIds)',
        {
          serviceLocationIds,
        },
      )
      .andWhere('reservation.status IN (:...statuses)', {
        statuses: BLOCKING_RESERVATION_STATUSES,
      })
      .andWhere('reservation.deletedAt IS NULL')
      .andWhere('reservation.startAt < :endAt', { endAt })
      .andWhere('reservation.endAt > :startAt', { startAt });
    if (excludedId)
      qb.andWhere('reservation.id != :excludedId', { excludedId });
    if (await qb.getExists()) {
      throw new ConflictException({
        code: 'RESERVATION_CONFLICT',
        message: 'Una de las mesas ya tiene una reserva en ese horario.',
      });
    }
  }

  private assertPartySize(partySize: number, tables: ServiceLocation[]) {
    const hasInvalidCapacity = tables.some(
      (table) =>
        table.capacity === null ||
        !Number.isInteger(table.capacity) ||
        table.capacity <= 0,
    );
    const capacity = tables.reduce<number>((total, table) => {
      return total + (table.capacity ?? 0);
    }, 0);
    if (
      !Number.isInteger(partySize) ||
      partySize <= 0 ||
      hasInvalidCapacity ||
      capacity <= 0 ||
      partySize > capacity
    ) {
      throw new BadRequestException({
        code: 'RESERVATION_PARTY_SIZE_INVALID',
        message: 'La cantidad de personas supera la capacidad de las mesas.',
      });
    }
  }

  private async lockRestaurant(
    manager: EntityManager,
    restaurantId: string,
    mode: 'pessimistic_read' | 'pessimistic_write' = 'pessimistic_read',
  ) {
    const restaurant = await manager.getRepository(Restaurant).findOne({
      where: { id: restaurantId },
      lock: { mode },
    });
    if (!restaurant) this.restaurantNotFound();
    return restaurant!;
  }

  private reservationShifts(openingHours: OpeningHours | null | undefined) {
    return (openingHours ?? []).flatMap(({ day, periods }) =>
      periods.map((period, index): ReservationShift => ({
        id:
          period.id ?? this.legacyShiftId(day, period.start, period.end, index),
        name: period.name?.trim() || this.defaultShiftName(day, period.start),
        day,
        start: period.start,
        end: period.end,
        isEnabled: period.isEnabled ?? true,
      })),
    );
  }

  private toOpeningHours(shifts: ReservationShift[]): OpeningHours {
    return OPENING_HOUR_DAYS.map((day) => ({
      day,
      periods: shifts
        .filter((shift) => shift.day === day)
        .sort((left, right) => {
          const difference =
            this.timeToMinutes(left.start) - this.timeToMinutes(right.start);
          return difference || left.id.localeCompare(right.id);
        })
        .map((shift) => ({
          id: shift.id,
          name: shift.name,
          start: shift.start,
          end: shift.end,
          isEnabled: shift.isEnabled,
        })),
    }));
  }

  private hasShiftConfiguration(openingHours: OpeningHours | null | undefined) {
    return Array.isArray(openingHours) && openingHours.length > 0;
  }

  private assertShiftSetValid(shifts: ReservationShift[]) {
    const ids = new Set<string>();
    const intervals: Array<{ start: number; end: number }> = [];

    for (const shift of shifts) {
      if (
        !shift.id ||
        !shift.name.trim() ||
        !DAY_INDEX.has(shift.day) ||
        !this.isLocalTime(shift.start) ||
        !this.isLocalTime(shift.end) ||
        shift.start === shift.end ||
        ids.has(shift.id)
      ) {
        throw new BadRequestException({
          code: 'INVALID_RESERVATION_SHIFT',
          message: 'Los datos del turno de reservas no son válidos.',
        });
      }
      ids.add(shift.id);

      if (!shift.isEnabled) continue;

      const day = DAY_INDEX.get(shift.day)!;
      const start = this.timeToMinutes(shift.start);
      const end = this.timeToMinutes(shift.end);
      intervals.push({
        start: day * 1440 + start,
        end: day * 1440 + end + (end < start ? 1440 : 0),
      });
    }

    const weekMinutes = 7 * 1440;
    for (let index = 0; index < intervals.length; index += 1) {
      for (
        let otherIndex = index + 1;
        otherIndex < intervals.length;
        otherIndex += 1
      ) {
        const current = intervals[index];
        const other = intervals[otherIndex];
        for (const offset of [-weekMinutes, 0, weekMinutes]) {
          if (
            current.start < other.end + offset &&
            other.start + offset < current.end
          ) {
            throw new ConflictException({
              code: 'RESERVATION_SHIFTS_OVERLAP',
              message: 'Los turnos habilitados no pueden superponerse.',
            });
          }
        }
      }
    }
  }

  private assertReservationWithinShift(
    restaurant: Restaurant,
    startAt: Date,
    endAt: Date,
  ) {
    if (this.isReservationWithinShift(restaurant, startAt, endAt)) return;

    throw new ConflictException({
      code: 'RESERVATION_OUTSIDE_SHIFT',
      message:
        'El restaurante no acepta reservas durante el horario seleccionado.',
    });
  }

  private isReservationWithinShift(
    restaurant: Restaurant,
    startAt: Date,
    endAt: Date,
  ) {
    if (!this.hasShiftConfiguration(restaurant.openingHours)) return true;

    const start = this.localDateTime(startAt, restaurant.timezone);
    const end = this.localDateTime(endAt, restaurant.timezone);

    return this.reservationShifts(restaurant.openingHours).some((shift) => {
      if (!shift.isEnabled) return false;

      const startMinute = this.timeToMinutes(shift.start);
      const endMinute = this.timeToMinutes(shift.end);
      const shiftDayIndex = DAY_INDEX.get(shift.day)!;
      const startDayIndex = DAY_INDEX.get(start.day)!;
      const crossesMidnight = endMinute < startMinute;
      let anchorDate: string | null = null;

      if (shiftDayIndex === startDayIndex && start.minute >= startMinute) {
        anchorDate = start.date;
      } else if (
        crossesMidnight &&
        (shiftDayIndex + 1) % OPENING_HOUR_DAYS.length === startDayIndex &&
        start.minute < endMinute
      ) {
        anchorDate = this.addDays(start.date, -1);
      }

      if (!anchorDate) return false;

      const shiftEnd = {
        date: this.addDays(anchorDate, crossesMidnight ? 1 : 0),
        minute: endMinute,
      };

      return this.compareLocalDateTime(end, shiftEnd) <= 0;
    });
  }

  private localDateTime(value: Date, timezone: string): LocalDateTime {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'long',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(value);
    const values = new Map(
      parts
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, part.value]),
    );
    const day = WEEKDAY_TO_OPENING_HOUR_DAY[values.get('weekday') ?? ''];

    if (!day) {
      throw new BadRequestException({
        code: 'RESERVATION_TIMEZONE_INVALID',
        message: 'La zona horaria del restaurante no es válida.',
      });
    }

    const year = values.get('year');
    const month = values.get('month');
    const date = values.get('day');
    const hour = Number(values.get('hour'));
    const minute = Number(values.get('minute'));
    if (
      !year ||
      !month ||
      !date ||
      !Number.isInteger(hour) ||
      !Number.isInteger(minute)
    ) {
      throw new BadRequestException({
        code: 'RESERVATION_TIMEZONE_INVALID',
        message: 'La zona horaria del restaurante no es válida.',
      });
    }

    return {
      date: `${year}-${month}-${date}`,
      day,
      minute: hour * 60 + minute,
    };
  }

  private compareLocalDateTime(
    left: Pick<LocalDateTime, 'date' | 'minute'>,
    right: Pick<LocalDateTime, 'date' | 'minute'>,
  ) {
    if (left.date < right.date) return -1;
    if (left.date > right.date) return 1;
    return left.minute - right.minute;
  }

  private addDays(date: string, days: number) {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days))
      .toISOString()
      .slice(0, 10);
  }

  private legacyShiftId(
    day: OpeningHourDay,
    start: string,
    end: string,
    index: number,
  ) {
    return `legacy-${day}-${start.replace(':', '')}-${end.replace(':', '')}-${index}`;
  }

  private defaultShiftName(day: OpeningHourDay, start: string) {
    return `${day} ${start}`;
  }

  private isLocalTime(value: string) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  private timeToMinutes(value: string) {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  }

  private resolveCreateTableSelection(dto: CreateReservationDto) {
    return this.resolveTableSelection(
      dto.serviceLocationId,
      dto.serviceLocationIds,
    );
  }

  private resolveUpdateTableSelection(
    dto: UpdateReservationDto,
    primaryLocationId: string,
    currentLocationIds: string[],
  ) {
    const fallback = {
      primaryLocationId,
      locationIds:
        currentLocationIds.length > 0
          ? currentLocationIds
          : [primaryLocationId],
    };

    if (!this.hasTableSelection(dto)) return fallback;

    return this.resolveTableSelection(
      dto.serviceLocationId,
      dto.serviceLocationIds,
    );
  }

  private resolveTableSelection(
    serviceLocationId?: string,
    serviceLocationIds?: string[],
  ) {
    const requestedIds =
      serviceLocationIds ?? (serviceLocationId ? [serviceLocationId] : []);

    if (!requestedIds.length) {
      throw new BadRequestException({
        code: 'RESERVATION_TABLE_REQUIRED',
        message: 'Debés seleccionar al menos una mesa para la reserva.',
      });
    }
    if (serviceLocationId && !requestedIds.includes(serviceLocationId)) {
      throw new BadRequestException({
        code: 'RESERVATION_PRIMARY_TABLE_NOT_INCLUDED',
        message: 'La mesa principal debe pertenecer al conjunto seleccionado.',
      });
    }

    return {
      primaryLocationId: serviceLocationId ?? requestedIds[0],
      locationIds: [...requestedIds].sort(),
    };
  }

  private hasTableSelection(dto: UpdateReservationDto) {
    return (
      dto.serviceLocationId !== undefined ||
      dto.serviceLocationIds !== undefined
    );
  }

  private async replaceReservationLocations(
    manager: EntityManager,
    reservationId: string,
    serviceLocationIds: string[],
  ) {
    await manager.getRepository(ReservationLocation).delete({ reservationId });
    await manager.getRepository(ReservationLocation).save(
      serviceLocationIds.map((serviceLocationId) => ({
        reservationId,
        serviceLocationId,
      })),
    );
  }

  private async findReservationLocationIds(
    manager: EntityManager,
    reservationId: string,
    lock: boolean,
  ) {
    const locations = await manager.getRepository(ReservationLocation).find({
      where: { reservationId },
      order: { serviceLocationId: 'ASC' },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });

    return locations.map((location) => location.serviceLocationId);
  }

  private async findTablesByReservationIds(
    manager: EntityManager,
    reservationIds: string[],
  ) {
    const tablesByReservationId = new Map<string, ServiceLocation[]>();
    if (!reservationIds.length) return tablesByReservationId;

    const assignments = await manager.getRepository(ReservationLocation).find({
      where: { reservationId: In(reservationIds) },
      relations: { serviceLocation: true },
      order: { reservationId: 'ASC', serviceLocationId: 'ASC' },
    });

    for (const assignment of assignments) {
      const tables = tablesByReservationId.get(assignment.reservationId) ?? [];
      tables.push(assignment.serviceLocation);
      tablesByReservationId.set(assignment.reservationId, tables);
    }

    return tablesByReservationId;
  }

  private primaryTable(tables: ServiceLocation[], primaryLocationId: string) {
    const table = tables.find((item) => item.id === primaryLocationId);
    if (!table) this.tableUnavailable();
    return table!;
  }

  private assertTableSetGeometry(tables: ServiceLocation[]) {
    if (tables.length < 2) return;

    const rectangles = tables.map((table) => this.toRectangle(table));
    const adjacency = new Map<string, string[]>(
      rectangles.map((rectangle) => [rectangle.id, []] as [string, string[]]),
    );

    for (let index = 0; index < rectangles.length; index += 1) {
      for (
        let otherIndex = index + 1;
        otherIndex < rectangles.length;
        otherIndex += 1
      ) {
        const left = rectangles[index];
        const right = rectangles[otherIndex];

        if (this.overlaps(left, right)) {
          throw new ConflictException({
            code: 'TABLE_POSITION_CONFLICT',
            message: 'Las mesas seleccionadas se superponen.',
          });
        }
        if (this.areAdjacent(left, right)) {
          adjacency.get(left.id)?.push(right.id);
          adjacency.get(right.id)?.push(left.id);
        }
      }
    }

    const visited = new Set<string>();
    const pending = [rectangles[0].id];
    while (pending.length) {
      const locationId = pending.pop()!;
      if (visited.has(locationId)) continue;
      visited.add(locationId);
      for (const adjacentId of adjacency.get(locationId) ?? []) {
        if (!visited.has(adjacentId)) pending.push(adjacentId);
      }
    }

    if (visited.size !== rectangles.length) {
      throw new ConflictException({
        code: 'TABLES_NOT_ADJACENT',
        message: 'Las mesas deben formar un conjunto conectado.',
      });
    }
  }

  private toRectangle(location: ServiceLocation): TableRectangle {
    const rotated = location.rotation === 90 || location.rotation === 270;

    return {
      id: location.id,
      x: location.positionX,
      y: location.positionY,
      width: rotated ? location.height : location.width,
      height: rotated ? location.width : location.height,
    };
  }

  private overlaps(left: TableRectangle, right: TableRectangle) {
    return (
      left.x < right.x + right.width &&
      left.x + left.width > right.x &&
      left.y < right.y + right.height &&
      left.y + left.height > right.y
    );
  }

  private areAdjacent(left: TableRectangle, right: TableRectangle) {
    const sharesVerticalEdge =
      (left.x + left.width === right.x || right.x + right.width === left.x) &&
      Math.max(left.y, right.y) <
        Math.min(left.y + left.height, right.y + right.height);
    const sharesHorizontalEdge =
      (left.y + left.height === right.y || right.y + right.height === left.y) &&
      Math.max(left.x, right.x) <
        Math.min(left.x + left.width, right.x + right.width);

    return sharesVerticalEdge || sharesHorizontalEdge;
  }

  private async assertActiveFloor(restaurantId: string, floorId: string) {
    const floor = await this.dataSource.getRepository(Floor).findOneBy({
      id: floorId,
      restaurantId,
      deletedAt: IsNull(),
    });
    if (!floor) {
      throw new NotFoundException({
        code: 'RESERVATION_FLOOR_UNAVAILABLE',
        message: 'Piso no disponible para reservas.',
      });
    }
  }

  private availabilityUnavailableReason(
    location: ServiceLocation,
    partySize: number,
    unavailableByReservation: ReadonlySet<string>,
    allowCombining: boolean,
    reservationWindowOpen: boolean,
  ) {
    if (!reservationWindowOpen) return 'RESERVATION_OUTSIDE_SHIFT';
    if (!location.isEnabled) return 'TABLE_DISABLED';
    if (
      !location.capacity ||
      (!allowCombining && location.capacity < partySize)
    ) {
      return 'CAPACITY_INSUFFICIENT';
    }
    if (unavailableByReservation.has(location.id)) {
      return 'RESERVATION_CONFLICT';
    }
    return null;
  }

  private blocksAvailability(status: ReservationStatus) {
    return BLOCKING_RESERVATION_STATUSES.includes(status);
  }

  private assertStatusTransition(
    current: ReservationStatus,
    next: ReservationStatus,
  ) {
    const transitions: Record<ReservationStatus, readonly ReservationStatus[]> =
      {
        [ReservationStatus.PENDING]: [
          ReservationStatus.CONFIRMED,
          ReservationStatus.CANCELLED,
        ],
        [ReservationStatus.CONFIRMED]: [
          ReservationStatus.SEATED,
          ReservationStatus.CANCELLED,
          ReservationStatus.NO_SHOW,
        ],
        [ReservationStatus.SEATED]: [ReservationStatus.COMPLETED],
        [ReservationStatus.CANCELLED]: [],
        [ReservationStatus.COMPLETED]: [],
        [ReservationStatus.NO_SHOW]: [],
      };

    if (!transitions[current].includes(next)) {
      throw new ConflictException({
        code: 'RESERVATION_STATUS_TRANSITION_INVALID',
        message: 'La transición de estado de la reserva no está permitida.',
      });
    }
  }

  private instant(value: string, field: 'startAt' | 'endAt') {
    if (typeof value !== 'string') {
      throw new BadRequestException({
        code: 'RESERVATION_TIME_INVALID',
        message: `${field} debe ser un instante ISO 8601 válido.`,
      });
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException({
        code: 'RESERVATION_TIME_INVALID',
        message: `${field} debe ser un instante ISO 8601 válido.`,
      });
    }
    return date;
  }

  private assertInterval(startAt: Date, endAt: Date) {
    if (endAt <= startAt) {
      throw new BadRequestException({
        code: 'RESERVATION_INTERVAL_INVALID',
        message: 'endAt debe ser posterior a startAt.',
      });
    }
  }

  private calendarRange(from?: string, to?: string) {
    if (from) this.assertCalendarDate(from);
    if (to) this.assertCalendarDate(to);
    if (from && to && from > to) {
      throw new BadRequestException({
        code: 'RESERVATION_DATE_RANGE_INVALID',
        message: 'from no puede ser posterior a to.',
      });
    }
    return {
      from,
      to: to ? this.nextCalendarDate(to) : undefined,
    };
  }

  private assertCalendarDate(value: string) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new BadRequestException({
        code: 'RESERVATION_DATE_INVALID',
        message: 'La fecha del calendario no es válida.',
      });
    }
  }

  private nextCalendarDate(value: string) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + 1))
      .toISOString()
      .slice(0, 10);
  }

  private response(reservation: Reservation, tables: ServiceLocation[] = []) {
    const assignedTables = (
      tables.length
        ? tables
        : (reservation.locations?.map(
            (location) => location.serviceLocation,
          ) ?? [reservation.serviceLocation])
    )
      .filter((table): table is ServiceLocation => Boolean(table))
      .sort((left, right) => left.id.localeCompare(right.id));
    const primaryTable =
      assignedTables.find(
        (table) => table.id === reservation.serviceLocationId,
      ) ?? reservation.serviceLocation;

    return {
      id: reservation.id,
      serviceLocationId: reservation.serviceLocationId,
      serviceLocationIds: assignedTables.map((table) => table.id),
      tableName: primaryTable?.name ?? null,
      tables: assignedTables.map((table) => ({
        id: table.id,
        name: table.name,
        floorId: table.floorId,
        capacity: table.capacity,
      })),
      customerName: reservation.customerName,
      customerPhone: reservation.customerPhone ?? null,
      partySize: reservation.partySize,
      startAt: reservation.startAt,
      endAt: reservation.endAt,
      status: reservation.status,
      notes: reservation.notes ?? null,
      createdAt: reservation.createdAt,
      updatedAt: reservation.updatedAt,
    };
  }

  private tableUnavailable(): never {
    throw new NotFoundException({
      code: 'RESERVATION_TABLE_UNAVAILABLE',
      message: 'La mesa no está disponible para reservas.',
    });
  }

  private shiftNotFound(): never {
    throw new NotFoundException({
      code: 'RESERVATION_SHIFT_NOT_FOUND',
      message: 'Turno de reservas no encontrado.',
    });
  }

  private restaurantNotFound(): never {
    throw new NotFoundException({
      code: 'RESTAURANT_NOT_FOUND',
      message: 'Restaurante no encontrado.',
    });
  }

  private notFound(): never {
    throw new NotFoundException({
      code: 'RESERVATION_NOT_FOUND',
      message: 'Reserva no encontrada.',
    });
  }
}
