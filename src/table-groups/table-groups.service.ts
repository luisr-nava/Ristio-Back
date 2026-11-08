import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, In, IsNull } from 'typeorm';
import {
  Account,
  AccountServiceType,
  AccountStatus,
} from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Floor } from '../floors/entities/floor.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
import { CreateTableGroupDto } from './dto/create-table-group.dto.js';
import { TableGroupLocation } from './entities/table-group-location.entity.js';
import { TableGroup } from './entities/table-group.entity.js';

type TableRectangle = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

@Injectable()
export class TableGroupsService {
  constructor(private readonly dataSource: DataSource) {}

  async createTableGroup(
    restaurantId: string,
    ownerId: string,
    dto: CreateTableGroupDto,
  ) {
    const locationIds = dto.locationIds;

    if (
      !Array.isArray(locationIds) ||
      locationIds.length < 2 ||
      new Set(locationIds).size !== locationIds.length ||
      !isUUID(dto.floorId, '4') ||
      locationIds.some((locationId) => !isUUID(locationId, '4'))
    ) {
      throw new BadRequestException({
        code: 'INVALID_TABLE_GROUP',
        message: 'Debe seleccionar al menos dos mesas diferentes.',
      });
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const floor = await manager.getRepository(Floor).findOne({
          where: { id: dto.floorId, restaurantId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!floor || floor.deletedAt) {
          throw new NotFoundException({
            code: 'FLOOR_NOT_FOUND',
            message: 'Piso no encontrado.',
          });
        }

        const locations: ServiceLocation[] = [];

        for (const locationId of [...locationIds].sort()) {
          const location = await manager
            .getRepository(ServiceLocation)
            .findOne({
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
            location.deletedAt
          ) {
            throw new NotFoundException({
              code: 'SERVICE_LOCATION_NOT_FOUND',
              message: 'Mesa no encontrada.',
            });
          }

          if (!location.isEnabled) {
            throw new BadRequestException({
              code: 'INVALID_TABLE_GROUP',
              message: 'Solo se pueden agrupar mesas habilitadas.',
            });
          }

          locations.push(location);
        }

        const activeMembership = await manager
          .getRepository(TableGroupLocation)
          .findOne({
            where: {
              serviceLocationId: In(locationIds),
              releasedAt: IsNull(),
            },
          });

        if (activeMembership) {
          throw new ConflictException({
            code: 'TABLE_ALREADY_GROUPED',
            message: 'Una de las mesas ya pertenece a una agrupación activa.',
          });
        }

        this.assertGroupGeometry(locations);

        const capacity = this.calculateTableCapacity(locations);

        const group = await manager.getRepository(TableGroup).save({
          restaurantId,
          floorId: floor.id,
          createdBy: ownerId,
          dissolvedAt: null,
          dissolvedBy: null,
        });

        await manager.getRepository(TableGroupLocation).save(
          locations.map((location) => ({
            groupId: group.id,
            serviceLocationId: location.id,
            releasedAt: null,
          })),
        );

        return {
          id: group.id,
          floorId: group.floorId,
          capacity,
          createdAt: group.createdAt,
          locations: locations.map((location) => ({
            id: location.id,
            name: location.name,
            capacity: location.capacity,
            positionX: location.positionX,
            positionY: location.positionY,
            width: location.width,
            height: location.height,
            rotation: location.rotation,
          })),
        };
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException({
          code: 'TABLE_ALREADY_GROUPED',
          message: 'Una de las mesas ya pertenece a una agrupación activa.',
        });
      }

      throw error;
    }
  }

  async dissolveTableGroup(
    restaurantId: string,
    ownerId: string,
    groupId: string,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const initial = await manager.getRepository(TableGroup).findOne({
        where: { id: groupId, restaurantId },
      });

      if (!initial) {
        throw new NotFoundException({
          code: 'TABLE_GROUP_NOT_FOUND',
          message: 'Agrupación no encontrada.',
        });
      }

      const floor = await manager.getRepository(Floor).findOne({
        where: { id: initial.floorId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!floor || floor.deletedAt) {
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
      }

      const group = await manager.getRepository(TableGroup).findOne({
        where: { id: groupId, restaurantId, floorId: floor.id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!group) {
        throw new NotFoundException({
          code: 'TABLE_GROUP_NOT_FOUND',
          message: 'Agrupación no encontrada.',
        });
      }

      if (group.dissolvedAt) {
        throw new ConflictException({
          code: 'TABLE_GROUP_ALREADY_DISSOLVED',
          message: 'La agrupación ya fue disuelta.',
        });
      }

      const membershipReferences = await manager
        .getRepository(TableGroupLocation)
        .find({
          where: { groupId: group.id, releasedAt: IsNull() },
          order: { serviceLocationId: 'ASC' },
        });

      for (const membership of membershipReferences) {
        await manager.getRepository(ServiceLocation).findOne({
          where: { id: membership.serviceLocationId },
          lock: { mode: 'pessimistic_write' },
        });
      }

      const activeMemberships = await manager
        .getRepository(TableGroupLocation)
        .find({
          where: { groupId: group.id, releasedAt: IsNull() },
          order: { serviceLocationId: 'ASC' },
        });

      if (activeMemberships.length < 2) {
        throw new ConflictException({
          code: 'INVALID_TABLE_GROUP_STATE',
          message: 'La agrupación debe contener al menos dos mesas activas.',
        });
      }

      const locationIds = activeMemberships.map(
        (membership) => membership.serviceLocationId,
      );

      const sharedOpenAccount = await manager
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
          locationIds,
        })
        .groupBy('accountLocation.accountId')
        .having(
          'COUNT(DISTINCT accountLocation.serviceLocationId) >= :minimumLocations',
          { minimumLocations: 2 },
        )
        .getRawOne<{ accountId: string }>();

      if (sharedOpenAccount) {
        throw new ConflictException({
          code: 'TABLE_GROUP_SHARED_ACCOUNT_OPEN',
          message:
            'No podés desunir mesas mientras exista una cuenta compartida abierta.',
        });
      }

      const dissolvedAt = new Date();

      activeMemberships.forEach((membership) => {
        membership.releasedAt = dissolvedAt;
      });

      await manager.getRepository(TableGroupLocation).save(activeMemberships);

      group.dissolvedAt = dissolvedAt;
      group.dissolvedBy = ownerId;

      await manager.getRepository(TableGroup).save(group);

      return {
        id: group.id,
        dissolved: true,
        dissolvedAt: dissolvedAt.toISOString(),
        releasedLocationIds: activeMemberships.map(
          (membership) => membership.serviceLocationId,
        ),
      };
    });
  }

  async moveTableGroup(
    restaurantId: string,
    groupId: string,
    deltaX: number,
    deltaY: number,
  ) {
    if (!Number.isInteger(deltaX) || !Number.isInteger(deltaY)) {
      throw new BadRequestException({
        code: 'INVALID_TABLE_GROUP_STATE',
        message: 'Los desplazamientos deben ser números enteros.',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const initial = await manager.getRepository(TableGroup).findOne({
        where: { id: groupId, restaurantId },
      });

      if (!initial) {
        throw new NotFoundException({
          code: 'TABLE_GROUP_NOT_FOUND',
          message: 'Agrupación no encontrada.',
        });
      }

      const floor = await manager.getRepository(Floor).findOne({
        where: { id: initial.floorId, restaurantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!floor || floor.deletedAt) {
        throw new NotFoundException({
          code: 'FLOOR_NOT_FOUND',
          message: 'Piso no encontrado.',
        });
      }

      const group = await manager.getRepository(TableGroup).findOne({
        where: { id: groupId, restaurantId, floorId: floor.id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!group) {
        throw new NotFoundException({
          code: 'TABLE_GROUP_NOT_FOUND',
          message: 'Agrupación no encontrada.',
        });
      }

      if (group.dissolvedAt) {
        throw new ConflictException({
          code: 'TABLE_GROUP_ALREADY_DISSOLVED',
          message: 'La agrupación ya fue disuelta.',
        });
      }

      const membershipReferences = await manager
        .getRepository(TableGroupLocation)
        .find({
          where: { groupId: group.id, releasedAt: IsNull() },
          order: { serviceLocationId: 'ASC' },
        });

      if (membershipReferences.length < 2) {
        throw new ConflictException({
          code: 'INVALID_TABLE_GROUP_STATE',
          message: 'La agrupación debe contener al menos dos mesas activas.',
        });
      }

      const locations: ServiceLocation[] = [];

      for (const membership of membershipReferences) {
        const location = await manager.getRepository(ServiceLocation).findOne({
          where: {
            id: membership.serviceLocationId,
            restaurantId,
            floorId: floor.id,
          },
          lock: { mode: 'pessimistic_write' },
        });

        if (
          !location ||
          location.type !== ServiceLocationType.TABLE ||
          !location.isEnabled ||
          location.deletedAt
        ) {
          throw new ConflictException({
            code: 'INVALID_TABLE_GROUP_STATE',
            message:
              'La agrupación contiene una mesa que ya no está disponible.',
          });
        }

        locations.push(location);
      }

      const activeMemberships = await manager
        .getRepository(TableGroupLocation)
        .find({
          where: { groupId: group.id, releasedAt: IsNull() },
          order: { serviceLocationId: 'ASC' },
        });

      if (activeMemberships.length < 2) {
        throw new ConflictException({
          code: 'INVALID_TABLE_GROUP_STATE',
          message: 'La agrupación debe contener al menos dos mesas activas.',
        });
      }

      this.assertGroupGeometry(locations);

      const capacity = this.calculateTableCapacity(locations);

      const finalPositions = new Map<string, { x: number; y: number }>();

      for (const location of locations) {
        const rectangle = this.toRectangle(location);
        const x = rectangle.x + deltaX;
        const y = rectangle.y + deltaY;

        if (
          x < 0 ||
          y < 0 ||
          x + rectangle.width > floor.width ||
          y + rectangle.height > floor.height
        ) {
          throw new BadRequestException({
            code: 'TABLE_GROUP_OUT_OF_BOUNDS',
            message: 'La agrupación excede los límites del piso.',
          });
        }

        finalPositions.set(location.id, { x, y });
      }

      const locationIds = new Set(locations.map((location) => location.id));

      const obstacles = await manager.getRepository(ServiceLocation).find({
        where: {
          restaurantId,
          floorId: floor.id,
          deletedAt: IsNull(),
        },
      });

      for (const location of locations) {
        const position = finalPositions.get(location.id)!;
        const dimensions = this.toRectangle(location);
        const target = {
          id: location.id,
          x: position.x,
          y: position.y,
          width: dimensions.width,
          height: dimensions.height,
        };

        if (
          obstacles.some(
            (obstacle) =>
              !locationIds.has(obstacle.id) &&
              this.overlaps(target, this.toRectangle(obstacle)),
          )
        ) {
          throw new ConflictException({
            code: 'TABLE_POSITION_CONFLICT',
            message: 'La agrupación se superpone con otra ubicación.',
          });
        }
      }

      if (deltaX !== 0 || deltaY !== 0) {
        locations.forEach((location) => {
          const position = finalPositions.get(location.id)!;
          location.positionX = position.x;
          location.positionY = position.y;
        });

        await manager.getRepository(ServiceLocation).save(locations);
      }

      return {
        id: group.id,
        floorId: group.floorId,
        capacity,
        locations: locations.map((location) => ({
          id: location.id,
          name: location.name,
          capacity: location.capacity,
          positionX: finalPositions.get(location.id)!.x,
          positionY: finalPositions.get(location.id)!.y,
          width: location.width,
          height: location.height,
          rotation: location.rotation,
        })),
      };
    });
  }

  private calculateTableCapacity(locations: ServiceLocation[]): number {
    return locations.reduce<number>((total, location) => {
      const capacity = location.capacity;

      if (capacity === null || !Number.isInteger(capacity) || capacity <= 0) {
        throw new ConflictException({
          code: 'INVALID_TABLE_GROUP_STATE',
          message: 'Una mesa del grupo no tiene capacidad válida.',
        });
      }

      return total + capacity;
    }, 0);
  }

  private assertGroupGeometry(locations: ServiceLocation[]) {
    const rectangles = locations.map((location) => this.toRectangle(location));

    const adjacency = new Map<string, string[]>(
      rectangles.map((rectangle) => [rectangle.id, []] as [string, string[]]),
    );

    for (let index = 0; index < rectangles.length; index += 1) {
      for (
        let otherIndex = index + 1;
        otherIndex < rectangles.length;
        otherIndex += 1
      ) {
        const current = rectangles[index];
        const other = rectangles[otherIndex];

        if (this.overlaps(current, other)) {
          throw new ConflictException({
            code: 'TABLE_POSITION_CONFLICT',
            message: 'Las mesas seleccionadas se superponen.',
          });
        }

        if (this.areAdjacent(current, other)) {
          adjacency.get(current.id)?.push(other.id);
          adjacency.get(other.id)?.push(current.id);
        }
      }
    }

    const visited = new Set<string>();
    const pending = [rectangles[0].id];

    while (pending.length) {
      const id = pending.pop()!;

      if (visited.has(id)) continue;

      visited.add(id);

      for (const adjacentId of adjacency.get(id) ?? []) {
        if (!visited.has(adjacentId)) pending.push(adjacentId);
      }
    }

    if (visited.size !== rectangles.length) {
      throw new ConflictException({
        code: 'TABLES_NOT_ADJACENT',
        message: 'Las mesas deben formar una agrupación continua.',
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
}
