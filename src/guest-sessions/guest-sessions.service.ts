import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { envs } from '../config/envs.js';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { OrdersService } from '../orders/orders.service.js';
import { GuestIdempotencyOperation } from '../idempotency/entities/guest-idempotency-key.entity.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { QrAccessService } from './qr-access.service.js';

type GuestSessionPayload = {
  type: 'GUEST';
  accountId: string;
  restaurantId: string;
  serviceLocationId: string;
};
@Injectable()
export class GuestSessionsService {
  constructor(
    private readonly ds: DataSource,
    private readonly orders: OrdersService,
    private readonly jwt: JwtService,
    private readonly qrAccessService: QrAccessService,
    private readonly idempotencyService: IdempotencyService,
  ) {}
  async create(
    dto: { qrToken: string; customerReference?: string },
    authorization?: string,
    idempotencyKey?: string,
  ) {
    const { table } = await this.qrAccessService.resolveTable(dto.qrToken);
    const token = authorization?.replace(/^Bearer\s+/, '');
    if (token) {
      try {
        const p = await this.jwt.verifyAsync<GuestSessionPayload>(token, {
          secret: envs.jwtSecret,
        });
        if (p.type === 'GUEST') {
          const a = await this.ds.getRepository(Account).findOneBy({
            id: p.accountId,
            restaurantId: p.restaurantId,
            status: AccountStatus.OPEN,
          });
          if (
            a &&
            p.restaurantId === table.restaurantId &&
            p.serviceLocationId === table.id
          ) {
            return this.response(
              a.id,
              p.restaurantId,
              p.serviceLocationId,
              table.name,
            );
          }
        }
      } catch {}
    }
    const account = await this.idempotencyService.execute(
      {
        operation: GuestIdempotencyOperation.SESSION,
        restaurantId: table.restaurantId,
        scopeId: table.id,
        key: idempotencyKey,
        payload: {
          qrToken: dto.qrToken,
          customerReference: dto.customerReference ?? null,
        },
      },
      (manager) =>
        this.orders.createGuestTableAccountInTransaction(
          manager,
          table.restaurantId,
          table.id,
          dto.customerReference,
        ),
      (manager, accountId) =>
        manager.getRepository(Account).findOneBy({
          id: accountId,
          restaurantId: table.restaurantId,
          status: AccountStatus.OPEN,
        }),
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
