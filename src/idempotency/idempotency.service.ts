import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { isUUID } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import {
  GuestIdempotencyKey,
  GuestIdempotencyOperation,
} from './entities/guest-idempotency-key.entity.js';

type IdempotencyScope = {
  operation: GuestIdempotencyOperation;
  restaurantId: string;
  scopeId: string;
  key: string | undefined;
  payload: unknown;
};

type IdempotentResource = {
  id: string;
};

const RETENTION_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class IdempotencyService {
  constructor(private readonly dataSource: DataSource) {}

  async execute<Resource extends IdempotentResource>(
    scope: IdempotencyScope,
    create: (manager: EntityManager) => Promise<Resource>,
    find: (
      manager: EntityManager,
      resourceId: string,
    ) => Promise<Resource | null>,
  ): Promise<Resource> {
    const key = this.validateKey(scope.key);
    const keyHash = this.hash(key);
    const payloadHash = this.hash(this.stableStringify(scope.payload));

    try {
      return await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(GuestIdempotencyKey);
        const existing = await repository.findOne({
          where: {
            operation: scope.operation,
            restaurantId: scope.restaurantId,
            scopeId: scope.scopeId,
            keyHash,
          },
          lock: { mode: 'pessimistic_write' },
        });

        if (existing && existing.expiresAt > new Date()) {
          return this.resolveExisting(existing, payloadHash, find, manager);
        }

        if (existing) {
          await repository.remove(existing);
        }

        const resource = await create(manager);

        await repository.save(
          repository.create({
            operation: scope.operation,
            restaurantId: scope.restaurantId,
            scopeId: scope.scopeId,
            keyHash,
            payloadHash,
            resourceId: resource.id,
            expiresAt: new Date(Date.now() + RETENTION_MS),
          }),
        );

        return resource;
      });
    } catch (error) {
      if (!this.isScopeUniqueViolation(error)) {
        throw error;
      }

      return this.resolveCommittedResult(scope, keyHash, payloadHash, find);
    }
  }

  private async resolveCommittedResult<Resource extends IdempotentResource>(
    scope: Omit<IdempotencyScope, 'key' | 'payload'>,
    keyHash: string,
    payloadHash: string,
    find: (
      manager: EntityManager,
      resourceId: string,
    ) => Promise<Resource | null>,
  ): Promise<Resource> {
    const record = await this.dataSource
      .getRepository(GuestIdempotencyKey)
      .findOneBy({
        operation: scope.operation,
        restaurantId: scope.restaurantId,
        scopeId: scope.scopeId,
        keyHash,
      });

    if (!record || record.expiresAt <= new Date()) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_RESULT_UNAVAILABLE',
        message: 'No se pudo recuperar el resultado de la operación.',
      });
    }

    return this.resolveExisting(
      record,
      payloadHash,
      find,
      this.dataSource.manager,
    );
  }

  private async resolveExisting<Resource extends IdempotentResource>(
    record: GuestIdempotencyKey,
    payloadHash: string,
    find: (
      manager: EntityManager,
      resourceId: string,
    ) => Promise<Resource | null>,
    manager: EntityManager,
  ): Promise<Resource> {
    if (record.payloadHash !== payloadHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
        message: 'La clave de idempotencia ya fue utilizada con otro payload.',
      });
    }

    const resource = await find(manager, record.resourceId);

    if (!resource) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_RESULT_UNAVAILABLE',
        message: 'No se pudo recuperar el resultado de la operación.',
      });
    }

    return resource;
  }

  private validateKey(key: string | undefined): string {
    if (!key) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Debe enviar el header Idempotency-Key.',
      });
    }

    if (key.length > 36 || !isUUID(key, '4')) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Idempotency-Key debe ser un UUID v4 válido.',
      });
    }

    return key;
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value);
    }

    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }

    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .map(
        (key) => `${JSON.stringify(key)}:${this.stableStringify(record[key])}`,
      );

    return `{${entries.join(',')}}`;
  }

  private isScopeUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      'constraint' in error &&
      error.code === '23505' &&
      error.constraint === 'UQ_guest_idempotency_key_scope'
    );
  }
}
