import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { Floor } from '../floors/entities/floor.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import {
  CreateReservationDto,
  ListReservationsDto,
  UpdateReservationDto,
} from './dto/reservations.dto.js';
import {
  Reservation,
  ReservationStatus,
} from './entities/reservation.entity.js';

@Injectable()
export class ReservationsService {
  constructor(private readonly dataSource: DataSource) {}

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
    if (query.serviceLocationId)
      qb.andWhere('reservation.serviceLocationId = :serviceLocationId', {
        serviceLocationId: query.serviceLocationId,
      });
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
    const reservations = await qb
      .orderBy('reservation.startAt', 'ASC')
      .addOrderBy('reservation.id', 'ASC')
      .getMany();
    return reservations.map((reservation) => this.response(reservation));
  }

  async get(restaurantId: string, id: string) {
    const reservation = await this.dataSource
      .getRepository(Reservation)
      .findOne({
        where: { id, restaurantId, deletedAt: IsNull() },
        relations: { serviceLocation: true },
      });
    if (!reservation) this.notFound();
    return this.response(reservation!);
  }

  async create(restaurantId: string, dto: CreateReservationDto) {
    return this.dataSource.transaction(async (manager) => {
      const startAt = this.instant(dto.startAt, 'startAt');
      const endAt = this.instant(dto.endAt, 'endAt');
      this.assertInterval(startAt, endAt);
      const table = await this.lockAvailableTable(
        manager,
        restaurantId,
        dto.serviceLocationId,
      );
      this.assertPartySize(dto.partySize, table.capacity);
      const status = dto.status ?? ReservationStatus.CONFIRMED;
      if (status === ReservationStatus.CONFIRMED) {
        await this.assertNoConflict(
          manager,
          restaurantId,
          table.id,
          startAt,
          endAt,
        );
      }
      const reservation = await manager.getRepository(Reservation).save({
        restaurantId,
        serviceLocationId: table.id,
        customerName: dto.customerName.trim(),
        customerPhone: dto.customerPhone?.trim() || null,
        partySize: dto.partySize,
        startAt,
        endAt,
        status,
        notes: dto.notes?.trim() || null,
      });
      reservation.serviceLocation = table;
      return this.response(reservation);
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
      const targetLocationId =
        dto.serviceLocationId ?? reservation!.serviceLocationId;
      const table = await this.lockAvailableTable(
        manager,
        restaurantId,
        targetLocationId,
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
      const partySize = dto.partySize ?? reservation!.partySize;
      this.assertPartySize(partySize, table.capacity);
      const status = dto.status ?? reservation!.status;
      if (status === ReservationStatus.CONFIRMED) {
        await this.assertNoConflict(
          manager,
          restaurantId,
          table.id,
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
      reservation!.serviceLocationId = table.id;
      reservation!.partySize = partySize;
      reservation!.startAt = startAt;
      reservation!.endAt = endAt;
      reservation!.status = status;
      const saved = await manager.getRepository(Reservation).save(reservation!);
      saved.serviceLocation = table;
      return this.response(saved);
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

  private async lockAvailableTable(
    manager: EntityManager,
    restaurantId: string,
    serviceLocationId: string,
  ) {
    const location = await manager.getRepository(ServiceLocation).findOne({
      where: { id: serviceLocationId, restaurantId },
    });
    if (!location) this.tableUnavailable();
    const floor = await manager.getRepository(Floor).findOne({
      where: { id: location!.floorId, restaurantId, deletedAt: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!floor) this.tableUnavailable();
    const table = await manager.getRepository(ServiceLocation).findOne({
      where: {
        id: serviceLocationId,
        restaurantId,
        type: ServiceLocationType.TABLE,
        deletedAt: IsNull(),
        isEnabled: true,
      },
      lock: { mode: 'pessimistic_write' },
    });
    if (!table) this.tableUnavailable();
    return table!;
  }

  private async assertNoConflict(
    manager: EntityManager,
    restaurantId: string,
    serviceLocationId: string,
    startAt: Date,
    endAt: Date,
    excludedId?: string,
  ) {
    const qb = manager
      .getRepository(Reservation)
      .createQueryBuilder('reservation')
      .where('reservation.restaurantId = :restaurantId', { restaurantId })
      .andWhere('reservation.serviceLocationId = :serviceLocationId', {
        serviceLocationId,
      })
      .andWhere('reservation.status = :status', {
        status: ReservationStatus.CONFIRMED,
      })
      .andWhere('reservation.deletedAt IS NULL')
      .andWhere('reservation.startAt < :endAt', { endAt })
      .andWhere('reservation.endAt > :startAt', { startAt });
    if (excludedId)
      qb.andWhere('reservation.id != :excludedId', { excludedId });
    if (await qb.getExists()) {
      throw new ConflictException({
        code: 'RESERVATION_CONFLICT',
        message: 'La mesa ya tiene una reserva en ese horario.',
      });
    }
  }

  private assertPartySize(partySize: number, capacity: number | null) {
    if (
      !Number.isInteger(partySize) ||
      partySize <= 0 ||
      !capacity ||
      partySize > capacity
    ) {
      throw new BadRequestException({
        code: 'RESERVATION_PARTY_SIZE_INVALID',
        message: 'La cantidad de personas supera la capacidad de la mesa.',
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

  private response(reservation: Reservation) {
    return {
      id: reservation.id,
      serviceLocationId: reservation.serviceLocationId,
      tableName: reservation.serviceLocation?.name ?? null,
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

  private notFound(): never {
    throw new NotFoundException({
      code: 'RESERVATION_NOT_FOUND',
      message: 'Reserva no encontrada.',
    });
  }
}
