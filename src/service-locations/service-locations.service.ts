import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { Floor } from '../floors/entities/floor.entity.js';
import {
  Employee,
  EmployeeRole,
} from '../employees/entities/employee.entity.js';
import { CreateBarDto } from './dto/create-bar.dto.js';
import { CreateServiceLocationDto } from './dto/create-service-location.dto.js';
import { ListServiceLocationsDto } from './dto/list-service-locations.dto.js';
import {
  UpdateBarSeatsDto,
  UpdateServiceLocationDto,
} from './dto/update-service-location.dto.js';
import { TableGroupLocation } from '../table-groups/entities/table-group-location.entity.js';
import { BarSeat } from './entities/bar-seat.entity.js';
import {
  ServiceLocation,
  ServiceLocationShape,
  ServiceLocationType,
} from './entities/service-location.entity.js';

@Injectable()
export class ServiceLocationsService {
  constructor(
    @InjectRepository(ServiceLocation)
    private locations: Repository<ServiceLocation>,
    private dataSource: DataSource,
  ) {}

  async createTable(restaurantId: string, dto: CreateServiceLocationDto) {
    try {
      const location = await this.dataSource.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id: dto.floorId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!floor || floor.deletedAt)
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });
        if (dto.assignedWaiterId) {
          const waiter = await manager.getRepository(Employee).findOne({
            where: { id: dto.assignedWaiterId, restaurantId },
            lock: { mode: 'pessimistic_read' },
          });
          if (
            !waiter ||
            waiter.role !== EmployeeRole.WAITER ||
            !waiter.isActive ||
            waiter.deletedAt
          ) {
            throw new ConflictException({
              code: 'ASSIGNED_WAITER_UNAVAILABLE',
              message: 'El mozo asignado no está disponible.',
            });
          }
        }
        const rotation = dto.rotation ?? 0;
        const effectiveWidth =
          rotation === 90 || rotation === 270 ? dto.height : dto.width;
        const effectiveHeight =
          rotation === 90 || rotation === 270 ? dto.width : dto.height;
        const active = await manager.getRepository(ServiceLocation).find({
          where: {
            floorId: floor.id,
            restaurantId,
            deletedAt: IsNull(),
          },
        });
        const position = this.findFirstAvailablePosition(
          floor,
          active,
          effectiveWidth,
          effectiveHeight,
        );
        if (!position)
          throw new ConflictException({
            code: 'NO_AVAILABLE_TABLE_POSITION',
            message: 'No hay espacio disponible para ubicar la mesa.',
          });
        return manager.getRepository(ServiceLocation).save({
          restaurantId,
          floorId: floor.id,
          name: dto.name.trim(),
          normalizedName: this.normalize(dto.name),
          type: ServiceLocationType.TABLE,
          capacity: dto.capacity,
          shape: dto.shape,
          positionX: position.x,
          positionY: position.y,
          width: dto.width,
          height: dto.height,
          rotation,
          assignedWaiterId: dto.assignedWaiterId ?? null,
          qrToken: randomBytes(24).toString('base64url'),
          isEnabled: true,
        });
      });
      return this.toResponse(location);
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'SERVICE_LOCATION_ALREADY_EXISTS',
          message: 'Ya existe una ubicación activa con ese nombre.',
        });
      throw error;
    }
  }

  async createBar(restaurantId: string, dto: CreateBarDto) {
    const rotation = dto.rotation ?? 0;
    if (
      dto.type !== ServiceLocationType.BAR ||
      dto.shape !== ServiceLocationShape.RECTANGLE ||
      !Number.isInteger(dto.seatCount) ||
      dto.seatCount < 1 ||
      !Number.isInteger(dto.width) ||
      dto.width < 1 ||
      !Number.isInteger(dto.height) ||
      dto.height < 1 ||
      !Number.isInteger(rotation) ||
      ![0, 90, 180, 270].includes(rotation)
    ) {
      throw new BadRequestException({
        code: 'INVALID_BAR',
        message: 'Los datos de la barra no son válidos.',
      });
    }

    try {
      const result = await this.dataSource.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id: dto.floorId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!floor || floor.deletedAt)
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });

        if (dto.assignedWaiterId) {
          const waiter = await manager.getRepository(Employee).findOne({
            where: { id: dto.assignedWaiterId, restaurantId },
            lock: { mode: 'pessimistic_read' },
          });
          if (
            !waiter ||
            waiter.role !== EmployeeRole.WAITER ||
            !waiter.isActive ||
            waiter.deletedAt
          ) {
            throw new ConflictException({
              code: 'ASSIGNED_WAITER_UNAVAILABLE',
              message: 'El mozo asignado no está disponible.',
            });
          }
        }

        const effectiveWidth =
          rotation === 90 || rotation === 270 ? dto.height : dto.width;
        const effectiveHeight =
          rotation === 90 || rotation === 270 ? dto.width : dto.height;
        const activeLocations = await manager
          .getRepository(ServiceLocation)
          .find({
            where: {
              floorId: floor.id,
              restaurantId,
              deletedAt: IsNull(),
            },
          });
        const position = this.findFirstAvailablePosition(
          floor,
          activeLocations,
          effectiveWidth,
          effectiveHeight,
        );
        if (!position)
          throw new ConflictException({
            code: 'NO_AVAILABLE_BAR_POSITION',
            message: 'No hay espacio disponible para ubicar la barra.',
          });

        const bar = await manager.getRepository(ServiceLocation).save({
          restaurantId,
          floorId: floor.id,
          name: dto.name.trim(),
          normalizedName: this.normalize(dto.name),
          type: ServiceLocationType.BAR,
          capacity: null,
          shape: ServiceLocationShape.RECTANGLE,
          positionX: position.x,
          positionY: position.y,
          width: dto.width,
          height: dto.height,
          rotation,
          assignedWaiterId: dto.assignedWaiterId ?? null,
          qrToken: null,
          isEnabled: true,
        });
        const seats = await manager.getRepository(BarSeat).save(
          Array.from({ length: dto.seatCount }, (_, index) => ({
            barId: bar.id,
            seatNumber: index + 1,
            isEnabled: true,
            deletedAt: null,
            deletedBy: null,
          })),
        );

        return { bar, seats };
      });

      return this.toResponse(result.bar, result.seats);
    } catch (error) {
      const databaseError = error as { code?: string; constraint?: string };
      if (
        databaseError.code === '23505' &&
        (!databaseError.constraint ||
          databaseError.constraint === 'UQ_service_location_active_name')
      ) {
        throw new ConflictException({
          code: 'SERVICE_LOCATION_ALREADY_EXISTS',
          message: 'Ya existe una ubicación activa con ese nombre.',
        });
      }
      throw error;
    }
  }

  async list(restaurantId: string, q: ListServiceLocationsDto) {
    if (q.floorId) {
      const floor = await this.dataSource.getRepository(Floor).findOne({
        where: {
          id: q.floorId,
          restaurantId,
          deletedAt: IsNull(),
        },
      });
      if (!floor)
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
    }
    const page = q.page ?? 1,
      limit = q.limit ?? 20,
      archived = q.archived ?? false,
      cols = {
        name: 'location.normalizedName',
        createdAt: 'location.createdAt',
        archivedAt: 'location.deletedAt',
        positionX: 'location.positionX',
        positionY: 'location.positionY',
      } as const;
    const qb = this.locations
      .createQueryBuilder('location')
      .where('location.restaurantId=:restaurantId', { restaurantId });
    qb.andWhere(
      archived
        ? 'location.deletedAt IS NOT NULL'
        : 'location.deletedAt IS NULL',
    );
    if (q.floorId)
      qb.andWhere('location.floorId=:floorId', { floorId: q.floorId });
    if (q.type) qb.andWhere('location.type=:type', { type: q.type });
    if (q.isEnabled !== undefined)
      qb.andWhere('location.isEnabled=:isEnabled', { isEnabled: q.isEnabled });
    if (q.assignedWaiterId)
      qb.andWhere('location.assignedWaiterId=:assignedWaiterId', {
        assignedWaiterId: q.assignedWaiterId,
      });
    if (q.search?.trim())
      qb.andWhere('LOWER(location.name) LIKE :search', {
        search: `%${q.search.trim().toLowerCase()}%`,
      });
    const [items, total] = await qb
      .orderBy(
        cols[(q.sortBy ?? 'name') as keyof typeof cols],
        q.order === 'desc' ? 'DESC' : 'ASC',
      )
      .addOrderBy('location.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const barIds = items
      .filter((item) => item.type === ServiceLocationType.BAR)
      .map((item) => item.id);
    const barSeats = barIds.length
      ? await this.dataSource.getRepository(BarSeat).find({
          where: { barId: In(barIds), deletedAt: IsNull() },
          order: { barId: 'ASC', seatNumber: 'ASC', id: 'ASC' },
        })
      : [];
    const archivedBarSeats =
      q.includeArchivedSeats && barIds.length
        ? await this.dataSource.getRepository(BarSeat).find({
            where: {
              barId: In(barIds),
              deletedAt: Not(IsNull()),
            },
            order: { barId: 'ASC', seatNumber: 'ASC', id: 'ASC' },
          })
        : [];
    const seatsByBar = new Map<string, BarSeat[]>();
    for (const seat of barSeats) {
      const seats = seatsByBar.get(seat.barId) ?? [];
      seats.push(seat);
      seatsByBar.set(seat.barId, seats);
    }
    const archivedSeatsByBar = new Map<string, BarSeat[]>();
    for (const seat of archivedBarSeats) {
      const seats = archivedSeatsByBar.get(seat.barId) ?? [];
      seats.push(seat);
      archivedSeatsByBar.set(seat.barId, seats);
    }
    const totalPages = Math.ceil(total / limit);
    return {
      data: items.map((x) => {
        const response = this.toResponse(x, seatsByBar.get(x.id) ?? []);
        return {
          ...response,
          ...(archived ? { archivedAt: x.deletedAt } : {}),
          ...(q.includeArchivedSeats && x.type === ServiceLocationType.BAR
            ? {
                archivedSeats: (archivedSeatsByBar.get(x.id) ?? []).map(
                  (seat) => ({
                    ...this.toSeatResponse(seat),
                    archivedAt: seat.deletedAt,
                  }),
                ),
              }
            : {}),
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
    };
  }
  async updateServiceLocation(
    restaurantId: string,
    ownerId: string,
    id: string,
    dto: UpdateServiceLocationDto,
  ) {
    if (!Object.keys(dto).length) {
      throw new BadRequestException('Debe enviar al menos un campo editable.');
    }

    try {
      const result = await this.dataSource.transaction(async (manager) => {
        const current = await manager.getRepository(ServiceLocation).findOne({
          where: { id, restaurantId, deletedAt: IsNull() },
        });
        if (!current) this.throwLocationNotFound();

        const floor = await manager.getRepository(Floor).findOne({
          where: { id: current.floorId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!floor || floor.deletedAt) this.throwFloorNotFound();

        const location = await manager.getRepository(ServiceLocation).findOne({
          where: { id, floorId: floor.id, restaurantId, deletedAt: IsNull() },
          lock: { mode: 'pessimistic_write' },
        });
        if (!location) this.throwLocationNotFound();

        const hasSeatUpdates = dto.seats !== undefined;
        if (
          hasSeatUpdates &&
          (dto.seats === null ||
            typeof dto.seats !== 'object' ||
            Array.isArray(dto.seats))
        ) {
          throw new BadRequestException({
            code: 'INVALID_BAR_SEAT_UPDATE',
            message: 'Las operaciones de asientos no son válidas.',
          });
        }
        if (hasSeatUpdates && location.type !== ServiceLocationType.BAR) {
          throw new BadRequestException({
            code: 'BAR_SEATS_NOT_ALLOWED',
            message: 'Los asientos solo se pueden administrar en una barra.',
          });
        }

        const updatesGeometry = [
          'positionX',
          'positionY',
          'width',
          'height',
          'rotation',
        ].some((field) => field in dto);
        const blocksGroupedTable =
          location.type === ServiceLocationType.TABLE &&
          (updatesGeometry || dto.isEnabled === false);
        if (blocksGroupedTable) {
          const membership = await manager
            .getRepository(TableGroupLocation)
            .findOne({
              where: {
                serviceLocationId: location.id,
                releasedAt: IsNull(),
                group: { dissolvedAt: IsNull() },
              },
            });
          if (membership) {
            throw new ConflictException({
              code: 'TABLE_GROUP_ACTIVE',
              message: updatesGeometry
                ? 'No podés mover individualmente una mesa que pertenece a una agrupación activa.'
                : 'No podés deshabilitar una mesa que pertenece a una agrupación activa.',
            });
          }
        }

        if (dto.assignedWaiterId) {
          await this.validateWaiter(
            manager,
            restaurantId,
            dto.assignedWaiterId,
          );
        }
        if (dto.capacity !== undefined) {
          if (location.type !== ServiceLocationType.TABLE) {
            throw new BadRequestException({
              code: 'BAR_CAPACITY_NOT_ALLOWED',
              message:
                'La capacidad de una barra se calcula desde sus asientos.',
            });
          }
          location.capacity = dto.capacity;
        }
        if (dto.name !== undefined) {
          location.name = dto.name.trim();
          location.normalizedName = this.normalize(dto.name);
        }
        if ('assignedWaiterId' in dto) {
          location.assignedWaiterId = dto.assignedWaiterId ?? null;
        }
        if (dto.isEnabled !== undefined) location.isEnabled = dto.isEnabled;

        if (updatesGeometry) {
          const positionX = dto.positionX ?? location.positionX;
          const positionY = dto.positionY ?? location.positionY;
          const width = dto.width ?? location.width;
          const height = dto.height ?? location.height;
          const rotation = dto.rotation ?? location.rotation;
          const dimensions = this.getEffectiveDimensions(
            width,
            height,
            rotation,
          );
          if (
            positionX + dimensions.width > floor.width ||
            positionY + dimensions.height > floor.height
          ) {
            throw new BadRequestException({
              code: 'TABLE_OUT_OF_BOUNDS',
              message: 'La ubicación excede los límites del piso.',
            });
          }
          const activeLocations = await manager
            .getRepository(ServiceLocation)
            .find({
              where: { floorId: floor.id, restaurantId, deletedAt: IsNull() },
            });
          if (
            activeLocations.some((other) => {
              if (other.id === location.id) return false;
              const otherDimensions = this.getEffectiveDimensions(
                other.width,
                other.height,
                other.rotation,
              );
              return (
                positionX < other.positionX + otherDimensions.width &&
                positionX + dimensions.width > other.positionX &&
                positionY < other.positionY + otherDimensions.height &&
                positionY + dimensions.height > other.positionY
              );
            })
          ) {
            throw new ConflictException({
              code: 'TABLE_POSITION_CONFLICT',
              message: 'La ubicación se superpone con otra ubicación.',
            });
          }
          location.positionX = positionX;
          location.positionY = positionY;
          location.width = width;
          location.height = height;
          location.rotation = rotation;
        }

        if (dto.seats !== undefined) {
          await this.applyBarSeatUpdates(manager, location, dto.seats, ownerId);
        }

        const saved = await manager
          .getRepository(ServiceLocation)
          .save(location);
        return {
          location: saved,
          seats:
            saved.type === ServiceLocationType.BAR
              ? await this.findActiveBarSeats(manager, saved.id)
              : [],
        };
      });
      return this.toResponse(result.location, result.seats);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException({
          code: 'SERVICE_LOCATION_ALREADY_EXISTS',
          message: 'Ya existe una ubicación activa con ese nombre.',
        });
      }
      throw error;
    }
  }
  async removeTable(restaurantId: string, id: string, deletedBy: string) {
    const location = await this.dataSource.transaction(async (manager) => {
      const current = await manager.getRepository(ServiceLocation).findOne({
        where: { id, restaurantId },
      });
      if (
        !current ||
        ![ServiceLocationType.TABLE, ServiceLocationType.BAR].includes(
          current.type,
        )
      )
        throw new NotFoundException({
          code: 'SERVICE_LOCATION_NOT_FOUND',
          message: 'Ubicación no encontrada.',
        });
      const floor = await manager.getRepository(Floor).findOne({
        where: { id: current.floorId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!floor || floor.deletedAt)
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
      const location = await manager.getRepository(ServiceLocation).findOne({
        where: { id, floorId: floor.id, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !location ||
        ![ServiceLocationType.TABLE, ServiceLocationType.BAR].includes(
          location.type,
        )
      )
        throw new NotFoundException({
          code: 'SERVICE_LOCATION_NOT_FOUND',
          message: 'Ubicación no encontrada.',
        });
      if (location.deletedAt)
        throw new ConflictException({
          code: 'SERVICE_LOCATION_ARCHIVED',
          message: 'La mesa está archivada.',
        });
      if (location.type === ServiceLocationType.TABLE) {
        const activeGroupMembership = await manager
          .getRepository(TableGroupLocation)
          .findOne({
            where: {
              serviceLocationId: location.id,
              releasedAt: IsNull(),
              group: { dissolvedAt: IsNull() },
            },
          });
        if (activeGroupMembership)
          throw new ConflictException({
            code: 'TABLE_GROUP_ACTIVE',
            message:
              'No podés archivar una mesa que pertenece a una agrupación activa.',
          });
      }
      location.deletedAt = new Date();
      location.deletedBy = deletedBy;
      return manager.getRepository(ServiceLocation).save(location);
    });
    return {
      id: location.id,
      archived: true,
      deletedAt: location.deletedAt,
      deletedBy: location.deletedBy,
    };
  }

  async restoreTable(restaurantId: string, locationId: string) {
    const initial = await this.locations.findOne({
      where: { id: locationId, restaurantId },
    });
    if (
      !initial ||
      ![ServiceLocationType.TABLE, ServiceLocationType.BAR].includes(
        initial.type,
      )
    )
      throw new NotFoundException({
        code: 'SERVICE_LOCATION_NOT_FOUND',
        message: 'Ubicación no encontrada.',
      });

    try {
      const restored = await this.dataSource.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id: initial.floorId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!floor || floor.deletedAt)
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });

        const location = await manager.getRepository(ServiceLocation).findOne({
          where: { id: locationId, floorId: floor.id, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          !location ||
          ![ServiceLocationType.TABLE, ServiceLocationType.BAR].includes(
            location.type,
          )
        )
          throw new NotFoundException({
            code: 'SERVICE_LOCATION_NOT_FOUND',
            message: 'Ubicación no encontrada.',
          });
        if (!location.deletedAt)
          throw new ConflictException({
            code: 'SERVICE_LOCATION_NOT_ARCHIVED',
            message: 'La mesa no está archivada.',
          });

        const effectiveWidth =
          location.rotation === 90 || location.rotation === 270
            ? location.height
            : location.width;
        const effectiveHeight =
          location.rotation === 90 || location.rotation === 270
            ? location.width
            : location.height;
        if (
          location.positionX + effectiveWidth > floor.width ||
          location.positionY + effectiveHeight > floor.height
        )
          throw new BadRequestException({
            code: 'TABLE_OUT_OF_BOUNDS',
            message: 'La mesa excede los límites del piso.',
          });

        const activeLocations = await manager
          .getRepository(ServiceLocation)
          .find({
            where: {
              floorId: floor.id,
              restaurantId,
              deletedAt: IsNull(),
            },
          });
        const overlaps = activeLocations.some((item) => {
          const itemWidth =
            item.rotation === 90 || item.rotation === 270
              ? item.height
              : item.width;
          const itemHeight =
            item.rotation === 90 || item.rotation === 270
              ? item.width
              : item.height;
          return (
            location.positionX < item.positionX + itemWidth &&
            location.positionX + effectiveWidth > item.positionX &&
            location.positionY < item.positionY + itemHeight &&
            location.positionY + effectiveHeight > item.positionY
          );
        });
        if (overlaps)
          throw new ConflictException({
            code: 'TABLE_POSITION_CONFLICT',
            message: 'La mesa se superpone con otra ubicación.',
          });

        if (
          activeLocations.some(
            (item) => item.normalizedName === location.normalizedName,
          )
        )
          throw new ConflictException({
            code: 'SERVICE_LOCATION_ALREADY_EXISTS',
            message: 'Ya existe una ubicación activa con ese nombre.',
          });

        if (location.assignedWaiterId) {
          const waiter = await manager.getRepository(Employee).findOne({
            where: { id: location.assignedWaiterId, restaurantId },
            lock: { mode: 'pessimistic_read' },
          });
          if (
            !waiter ||
            waiter.role !== EmployeeRole.WAITER ||
            !waiter.isActive ||
            waiter.deletedAt
          ) {
            location.assignedWaiterId = null;
          }
        }

        location.deletedAt = null;
        location.deletedBy = null;
        const saved = await manager
          .getRepository(ServiceLocation)
          .save(location);
        return {
          location: saved,
          seats:
            saved.type === ServiceLocationType.BAR
              ? await this.findActiveBarSeats(manager, saved.id)
              : [],
        };
      });
      return this.toResponse(restored.location, restored.seats);
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ConflictException({
          code: 'SERVICE_LOCATION_ALREADY_EXISTS',
          message: 'Ya existe una ubicación activa con ese nombre.',
        });
      throw error;
    }
  }

  private findFirstAvailablePosition(
    floor: Floor,
    locations: ServiceLocation[],
    tableWidth: number,
    tableHeight: number,
  ): { x: number; y: number } | null {
    const minimumCoordinate = 100;
    const xCandidates = new Set<number>([
      minimumCoordinate,
      floor.width - tableWidth,
    ]);
    const yCandidates = new Set<number>([
      minimumCoordinate,
      floor.height - tableHeight,
    ]);

    for (const location of locations) {
      const { width, height } = this.getEffectiveDimensions(
        location.width,
        location.height,
        location.rotation,
      );
      xCandidates.add(location.positionX + width);
      xCandidates.add(location.positionX - tableWidth);
      yCandidates.add(location.positionY + height);
      yCandidates.add(location.positionY - tableHeight);
    }

    const xs = [...xCandidates]
      .filter((x) => x >= minimumCoordinate)
      .sort((left, right) => left - right);
    const ys = [...yCandidates]
      .filter((y) => y >= minimumCoordinate)
      .sort((top, bottom) => top - bottom);

    for (const y of ys) {
      for (const x of xs) {
        if (x + tableWidth > floor.width || y + tableHeight > floor.height) {
          continue;
        }
        const overlaps = locations.some((location) => {
          const dimensions = this.getEffectiveDimensions(
            location.width,
            location.height,
            location.rotation,
          );
          return (
            x < location.positionX + dimensions.width &&
            x + tableWidth > location.positionX &&
            y < location.positionY + dimensions.height &&
            y + tableHeight > location.positionY
          );
        });
        if (!overlaps) return { x, y };
      }
    }

    return null;
  }

  private getEffectiveDimensions(
    width: number,
    height: number,
    rotation: number,
  ) {
    return rotation === 90 || rotation === 270
      ? { width: height, height: width }
      : { width, height };
  }

  private async findActiveBarSeats(manager: EntityManager, barId: string) {
    return manager.getRepository(BarSeat).find({
      where: { barId, deletedAt: IsNull() },
      order: { seatNumber: 'ASC', id: 'ASC' },
    });
  }

  private async applyBarSeatUpdates(
    manager: EntityManager,
    bar: ServiceLocation,
    updates: UpdateBarSeatsDto,
    ownerId: string,
  ) {
    const changes = updates.changes ?? [];
    if (
      ('changes' in updates && !Array.isArray(updates.changes)) ||
      (updates.add === undefined && changes.length === 0) ||
      (updates.add !== undefined &&
        (!Number.isInteger(updates.add) || updates.add < 1)) ||
      changes.some(
        (change) =>
          (change.isEnabled === undefined && change.archived === undefined) ||
          (change.isEnabled !== undefined && change.archived !== undefined) ||
          (typeof change.isEnabled !== 'undefined' &&
            typeof change.isEnabled !== 'boolean') ||
          (typeof change.archived !== 'undefined' &&
            typeof change.archived !== 'boolean'),
      )
    ) {
      throw new BadRequestException({
        code: 'INVALID_BAR_SEAT_UPDATE',
        message: 'Las operaciones de asientos no son válidas.',
      });
    }

    const ids = changes.map((change) => change.id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({
        code: 'INVALID_BAR_SEAT_UPDATE',
        message: 'No se puede modificar el mismo asiento más de una vez.',
      });
    }

    const repository = manager.getRepository(BarSeat);
    const seats = await repository.find({
      where: { barId: bar.id },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    const seatsById = new Map(seats.map((seat) => [seat.id, seat]));
    const changedSeats = new Set<BarSeat>();

    for (const change of changes) {
      const seat = seatsById.get(change.id);
      if (!seat) this.throwBarSeatNotFound();

      if (change.isEnabled !== undefined) {
        if (seat.deletedAt) this.throwBarSeatArchived();
        if (seat.isEnabled !== change.isEnabled) {
          seat.isEnabled = change.isEnabled;
          changedSeats.add(seat);
        }
      }

      if (change.archived === true) {
        if (seat.deletedAt) this.throwBarSeatArchived();
        seat.deletedAt = new Date();
        seat.deletedBy = ownerId;
        changedSeats.add(seat);
      }
      if (change.archived === false) {
        if (!seat.deletedAt) this.throwBarSeatNotArchived();
        seat.deletedAt = null;
        seat.deletedBy = null;
        changedSeats.add(seat);
      }
    }

    const lastSeatNumber = seats.reduce(
      (maximum, seat) => Math.max(maximum, seat.seatNumber),
      0,
    );
    const newSeats = Array.from({ length: updates.add ?? 0 }, (_, index) =>
      repository.create({
        barId: bar.id,
        seatNumber: lastSeatNumber + index + 1,
        isEnabled: true,
        deletedAt: null,
        deletedBy: null,
      }),
    );
    const activeNumbers = new Set<number>();
    for (const seat of [...seats, ...newSeats]) {
      if (seat.deletedAt) continue;
      if (activeNumbers.has(seat.seatNumber)) {
        throw new ConflictException({
          code: 'BAR_SEAT_NUMBER_CONFLICT',
          message: 'El número de asiento ya está ocupado.',
        });
      }
      activeNumbers.add(seat.seatNumber);
    }

    if (changedSeats.size) await repository.save([...changedSeats]);
    if (newSeats.length) await repository.save(newSeats);
  }

  private async validateWaiter(
    manager: EntityManager,
    restaurantId: string,
    waiterId: string,
  ) {
    const waiter = await manager.getRepository(Employee).findOne({
      where: { id: waiterId, restaurantId },
      lock: { mode: 'pessimistic_read' },
    });
    if (
      !waiter ||
      waiter.role !== EmployeeRole.WAITER ||
      !waiter.isActive ||
      waiter.deletedAt
    ) {
      throw new ConflictException({
        code: 'ASSIGNED_WAITER_UNAVAILABLE',
        message: 'El mozo asignado no está disponible.',
      });
    }
  }

  private throwLocationNotFound(): never {
    throw new NotFoundException({
      code: 'SERVICE_LOCATION_NOT_FOUND',
      message: 'Ubicación no encontrada.',
    });
  }

  private throwFloorNotFound(): never {
    throw new NotFoundException({
      code: 'FLOOR_NOT_FOUND',
      message: 'Piso no encontrado.',
    });
  }

  private throwBarSeatNotFound(): never {
    throw new NotFoundException({
      code: 'BAR_SEAT_NOT_FOUND',
      message: 'Asiento no encontrado.',
    });
  }

  private throwBarSeatArchived(): never {
    throw new ConflictException({
      code: 'BAR_SEAT_ARCHIVED',
      message: 'El asiento está archivado.',
    });
  }

  private throwBarSeatNotArchived(): never {
    throw new ConflictException({
      code: 'BAR_SEAT_NOT_ARCHIVED',
      message: 'El asiento no está archivado.',
    });
  }

  private toSeatResponse(seat: BarSeat) {
    return {
      id: seat.id,
      seatNumber: seat.seatNumber,
      isEnabled: seat.isEnabled,
      createdAt: seat.createdAt,
      updatedAt: seat.updatedAt,
    };
  }

  private normalize(name: string) {
    return name
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('es');
  }
  private toResponse(x: ServiceLocation, seats: BarSeat[] = []) {
    const response = {
      id: x.id,
      floorId: x.floorId,
      name: x.name,
      type: x.type,
      capacity: x.type === ServiceLocationType.BAR ? seats.length : x.capacity,
      shape: x.shape,
      positionX: x.positionX,
      positionY: x.positionY,
      width: x.width,
      height: x.height,
      rotation: x.rotation,
      assignedWaiterId: x.assignedWaiterId ?? null,
      qrToken: x.qrToken,
      isEnabled: x.isEnabled,
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
    };
    if (x.type !== ServiceLocationType.BAR) return response;

    return {
      ...response,
      seats: [...seats]
        .sort(
          (left, right) =>
            left.seatNumber - right.seatNumber ||
            left.id.localeCompare(right.id),
        )
        .map((seat) => ({
          id: seat.id,
          seatNumber: seat.seatNumber,
          isEnabled: seat.isEnabled,
          createdAt: seat.createdAt,
          updatedAt: seat.updatedAt,
        })),
    };
  }
}
