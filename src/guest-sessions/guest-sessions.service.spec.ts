import { JwtService } from '@nestjs/jwt';
import { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { GuestIdempotencyOperation } from '../idempotency/entities/guest-idempotency-key.entity.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { QrAccessService } from './qr-access.service.js';
import { GuestSessionsService } from './guest-sessions.service.js';

const key = '6fd1a5b9-46e0-4a2b-bf19-60f87dcb73da';
const account = { id: '33333333-3333-4333-8333-333333333333' };

function createService() {
  const manager = {
    getRepository: vi.fn().mockReturnValue({
      findOneBy: vi.fn().mockResolvedValue(account),
    }),
  } as unknown as EntityManager;
  const dataSource = {
    getRepository: vi.fn().mockReturnValue({
      findOneBy: vi.fn().mockResolvedValue(null),
    }),
  } as unknown as DataSource;
  const orders = {
    createGuestTableAccountInTransaction: vi.fn().mockResolvedValue(account),
  } as unknown as OrdersService;
  const jwt = {
    signAsync: vi.fn().mockResolvedValue('guest-access-token'),
    verifyAsync: vi.fn().mockRejectedValue(new Error('No guest token')),
  } as unknown as JwtService;
  const qrAccessService = {
    resolveTable: vi.fn().mockResolvedValue({
      table: {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Mesa 4',
        restaurantId: '11111111-1111-4111-8111-111111111111',
      },
    }),
  } as unknown as QrAccessService;
  const idempotencyService = {
    execute: vi.fn(
      async (
        _scope: unknown,
        create: (current: EntityManager) => Promise<typeof account>,
      ) => create(manager),
    ),
  } as unknown as IdempotencyService;

  return {
    service: new GuestSessionsService(
      dataSource,
      orders,
      jwt,
      qrAccessService,
      idempotencyService,
    ),
    idempotencyService,
    orders,
    dataSource,
    jwt,
  };
}

describe('GuestSessionsService', () => {
  it('opens a guest account through the idempotency reservation', async () => {
    const { service, idempotencyService, orders } = createService();

    await expect(
      service.create({ qrToken: 'table-token' }, undefined, key),
    ).resolves.toMatchObject({
      accountId: account.id,
      tableName: 'Mesa 4',
      accessToken: 'guest-access-token',
    });

    expect(idempotencyService.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: GuestIdempotencyOperation.SESSION,
        key,
        restaurantId: '11111111-1111-4111-8111-111111111111',
        scopeId: '22222222-2222-4222-8222-222222222222',
      }),
      expect.any(Function),
      expect.any(Function),
    );
    expect(orders.createGuestTableAccountInTransaction).toHaveBeenCalledOnce();
  });

  it('reuses an authorized guest session and returns the table name', async () => {
    const { service, idempotencyService, dataSource, jwt } = createService();

    vi.mocked(jwt.verifyAsync).mockResolvedValue({
      type: 'GUEST',
      accountId: account.id,
      restaurantId: '11111111-1111-4111-8111-111111111111',
      serviceLocationId: '22222222-2222-4222-8222-222222222222',
    });
    vi.mocked(dataSource.getRepository).mockReturnValue({
      findOneBy: vi.fn().mockResolvedValue(account),
    } as never);

    await expect(
      service.create({ qrToken: 'table-token' }, 'Bearer guest-token'),
    ).resolves.toMatchObject({
      accountId: account.id,
      tableName: 'Mesa 4',
    });

    expect(idempotencyService.execute).not.toHaveBeenCalled();
  });
});
