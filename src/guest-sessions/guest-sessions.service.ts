import { Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource, IsNull } from 'typeorm';
import { envs } from '../config/envs.js';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { OrdersService } from '../orders/orders.service.js';
import { Floor } from '../floors/entities/floor.entity.js';
import {
  ServiceLocation,
  ServiceLocationType,
} from '../service-locations/entities/service-location.entity.js';
@Injectable()
export class GuestSessionsService {
  constructor(
    private readonly ds: DataSource,
    private readonly orders: OrdersService,
    private readonly jwt: JwtService,
  ) {}
  async create(
    dto: { qrToken: string; customerReference?: string },
    authorization?: string,
  ) {
    const token = authorization?.replace(/^Bearer\s+/, '');
    if (token) {
      try {
        const p = await this.jwt.verifyAsync<any>(token, {
          secret: envs.jwtSecret,
        });
        if (p.type === 'GUEST') {
          const a = await this.ds.getRepository(Account).findOneBy({
            id: p.accountId,
            restaurantId: p.restaurantId,
            status: AccountStatus.OPEN,
          });
          if (a)
            return this.response(a.id, p.restaurantId, p.serviceLocationId, '');
        }
      } catch {}
    }
    const table = await this.ds.getRepository(ServiceLocation).findOne({
      where: {
        qrToken: dto.qrToken,
        type: ServiceLocationType.TABLE,
        deletedAt: IsNull(),
        isEnabled: true,
      },
      relations: { floor: true },
    });
    if (!table || !table.floor || table.floor.deletedAt)
      throw new NotFoundException({
        code: 'QR_TABLE_NOT_FOUND',
        message: 'Código QR no válido.',
      });
    const account = await this.orders.createGuestTableAccount(
      table.restaurantId,
      table.id,
      dto.customerReference,
    );
    return this.response(account.id, table.restaurantId, table.id, table.name);
  }
  private async response(
    accountId: string,
    restaurantId: string,
    serviceLocationId: string,
    tableName: string,
  ) {
    const accessToken = await this.jwt.signAsync(
      { type: 'GUEST', accountId, restaurantId, serviceLocationId },
      { secret: envs.jwtSecret, expiresIn: '2h' },
    );
    return {
      accountId,
      restaurantId,
      serviceLocationId,
      tableName,
      accessToken,
    };
  }
}
