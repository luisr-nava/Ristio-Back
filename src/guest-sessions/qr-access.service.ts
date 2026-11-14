import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';

type QrTableContext = {
  table: ServiceLocation;
  restaurant: Restaurant;
};

@Injectable()
export class QrAccessService {
  constructor(private readonly dataSource: DataSource) {}

  async resolveTable(qrToken: string): Promise<QrTableContext> {
    if (!qrToken || qrToken.length > 255) {
      this.throwInvalidQr();
    }

    const table = await this.dataSource.getRepository(ServiceLocation).findOne({
      where: {
        qrToken,
        type: ServiceLocationType.TABLE,
        deletedAt: IsNull(),
        isEnabled: true,
      },
      relations: {
        floor: true,
        restaurant: true,
      },
    });

    if (!table || !table.floor || table.floor.deletedAt || !table.restaurant) {
      this.throwInvalidQr();
    }

    return {
      table,
      restaurant: table.restaurant,
    };
  }

  async getPublicContext(qrToken: string) {
    const { table, restaurant } = await this.resolveTable(qrToken);

    return {
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        image: restaurant.imageUrl ?? null,
        currencyCode: restaurant.currencyCode,
        timezone: restaurant.timezone,
      },
      table: {
        id: table.id,
        name: table.name,
      },
    };
  }

  private throwInvalidQr(): never {
    throw new NotFoundException({
      code: 'QR_TABLE_NOT_FOUND',
      message: 'Código QR no válido.',
    });
  }
}
