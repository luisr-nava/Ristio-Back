import { createHash } from 'crypto';
import { ConflictException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { GuestIdempotencyOperation } from './entities/guest-idempotency-key.entity.js';
import { IdempotencyService } from './idempotency.service.js';

const key = '6fd1a5b9-46e0-4a2b-bf19-60f87dcb73da';
const restaurantId = '11111111-1111-4111-8111-111111111111';
const scopeId = '22222222-2222-4222-8222-222222222222';
const resourceId = '33333333-3333-4333-8333-333333333333';

const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function createService(existing?: {
  payloadHash: string;
  resourceId: string;
  expiresAt: Date;
}) {
  const repository = {
    findOne: vi.fn().mockResolvedValue(existing ?? null),
    findOneBy: vi.fn().mockResolvedValue(existing ?? null),
    create: vi.fn((value: object) => value),
    save: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const manager = {
    getRepository: vi.fn().mockReturnValue(repository),
  } as unknown as EntityManager;
  const dataSource = {
    transaction: vi.fn((callback: (current: EntityManager) => unknown) =>
      callback(manager),
    ),
    getRepository: vi.fn().mockReturnValue(repository),
    manager,
  } as unknown as DataSource;

  return {
    service: new IdempotencyService(dataSource),
    repository,
    manager,
  };
}

describe('IdempotencyService', () => {
  it('reserves a new guest operation and persists only hashed values', async () => {
    const { service, repository } = createService();
    const create = vi.fn().mockResolvedValue({ id: resourceId });
    const find = vi.fn();

    await expect(
      service.execute(
        {
          operation: GuestIdempotencyOperation.SESSION,
          restaurantId,
          scopeId,
          key,
          payload: { customerReference: null, qrToken: 'table-token' },
        },
        create,
        find,
      ),
    ).resolves.toEqual({ id: resourceId });

    expect(create).toHaveBeenCalledOnce();
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        keyHash: hash(key),
        payloadHash: hash('{"customerReference":null,"qrToken":"table-token"}'),
        resourceId,
      }),
    );
    expect(JSON.stringify(repository.create.mock.calls[0]?.[0])).not.toContain(
      key,
    );
  });

  it('returns the prior resource for the same key and payload', async () => {
    const payloadHash = hash(
      '{"items":[{"productId":"product-id","quantity":2}]}',
    );
    const { service, repository } = createService({
      payloadHash,
      resourceId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const create = vi.fn();
    const resource = { id: resourceId };
    const find = vi.fn().mockResolvedValue(resource);

    await expect(
      service.execute(
        {
          operation: GuestIdempotencyOperation.ORDER,
          restaurantId,
          scopeId,
          key,
          payload: { items: [{ productId: 'product-id', quantity: 2 }] },
        },
        create,
        find,
      ),
    ).resolves.toBe(resource);

    expect(create).not.toHaveBeenCalled();
    expect(find).toHaveBeenCalledWith(expect.anything(), resourceId);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('rejects reusing a key with a different payload', async () => {
    const { service } = createService({
      payloadHash: hash('{"items":[]}'),
      resourceId,
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      service.execute(
        {
          operation: GuestIdempotencyOperation.ORDER,
          restaurantId,
          scopeId,
          key,
          payload: { items: [{ productId: 'product-id', quantity: 1 }] },
        },
        vi.fn(),
        vi.fn(),
      ),
    ).rejects.toMatchObject<Partial<ConflictException>>({
      response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_CONFLICT' }),
    });
  });

  it('requires a UUID v4 idempotency key', async () => {
    const { service } = createService();

    await expect(
      service.execute(
        {
          operation: GuestIdempotencyOperation.ORDER,
          restaurantId,
          scopeId,
          key: undefined,
          payload: {},
        },
        vi.fn(),
        vi.fn(),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_REQUIRED' }),
    });
  });
});
