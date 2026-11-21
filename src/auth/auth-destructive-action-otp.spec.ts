import { HttpException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from './auth.service.js';
import {
  DestructiveAction,
  DestructiveActionOtp,
} from './entities/destructive-action-otp.entity.js';
import { User } from './entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';

function createHarness(initialRows: DestructiveActionOtp[] = []) {
  const rows = initialRows;
  const user = {
    id: 'owner-id',
    email: 'owner@example.com',
    fullName: 'Owner de prueba',
    isActive: true,
    isVerify: true,
  } as User;
  const restaurant = { id: 'restaurant-id', ownerId: user.id } as Restaurant;

  const userRepository = {
    findOne: vi.fn().mockResolvedValue(user),
  };
  const restaurantRepository = {
    findOneBy: vi.fn().mockResolvedValue(restaurant),
  };
  const otpRepository = {
    findOne: vi.fn(async ({ where }: { where: Record<string, string> }) => {
      const matching = rows.filter(
        (row) =>
          (!where.id || row.id === where.id) &&
          (!where.ownerId || row.ownerId === where.ownerId) &&
          (!where.action || row.action === where.action),
      );

      return (
        matching.sort(
          (left, right) =>
            right.generatedAt.getTime() - left.generatedAt.getTime(),
        )[0] ?? null
      );
    }),
    create: vi.fn((input: Partial<DestructiveActionOtp>) => ({
      id: `otp-${rows.length + 1}`,
      ...input,
    })),
    save: vi.fn(async (row: DestructiveActionOtp) => {
      if (!rows.some((item) => item.id === row.id)) rows.push(row);
      return row;
    }),
    createQueryBuilder: vi.fn(() => {
      let ownerFilter: string | undefined;
      let actionFilter: DestructiveAction | undefined;
      const applyParams = (params?: { ownerId?: string; action?: DestructiveAction }) => {
        ownerFilter = params?.ownerId ?? ownerFilter;
        actionFilter = params?.action ?? actionFilter;
      };
      const query = {
        update: () => query,
        set: () => query,
        where: (_sql: string, params?: { ownerId?: string; action?: DestructiveAction }) => {
          applyParams(params);
          return query;
        },
        andWhere: (_sql: string, params?: { ownerId?: string; action?: DestructiveAction }) => {
          applyParams(params);
          return query;
        },
        orderBy: () => query,
        setLock: () => query,
        getCount: async () =>
          rows.filter(
            (row) =>
              (!ownerFilter || row.ownerId === ownerFilter) &&
              (!actionFilter || row.action === actionFilter),
          ).length,
        getOne: async () =>
          rows
            .filter(
              (row) =>
                (!ownerFilter || row.ownerId === ownerFilter) &&
                (!actionFilter || row.action === actionFilter) &&
                row.deliveredAt &&
                !row.invalidatedAt &&
                !row.usedAt,
            )
            .sort(
              (left, right) =>
                right.generatedAt.getTime() - left.generatedAt.getTime(),
            )[0] ?? null,
        execute: async () => undefined,
      };

      return query;
    }),
  };

  const repositories = new Map<unknown, unknown>([
    [User, userRepository],
    [Restaurant, restaurantRepository],
    [DestructiveActionOtp, otpRepository],
  ]);
  const manager = {
    getRepository: (entity: unknown) => repositories.get(entity),
  };
  const dataSource = {
    transaction: async (work: (value: typeof manager) => Promise<unknown>) =>
      work(manager),
  } as unknown as DataSource;
  const emailService = {
    sendDestructiveActionOtpEmail: vi.fn().mockResolvedValue(undefined),
  };

  const service = new AuthService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    dataSource,
    {} as any,
    emailService as any,
    {} as any,
    {} as any,
  );

  return { service, rows, emailService, manager };
}

describe('AuthService destructive action OTPs', () => {
  it('sends a six-digit OTP with an exact one-hour expiry', async () => {
    const harness = createHarness();

    const response = await harness.service.requestDestructiveActionOtp(
      'owner-id',
      DestructiveAction.RESET_RESTAURANT_DATA,
    );

    expect(response).toEqual({
      message: 'Te enviamos un código de verificación.',
      expiresIn: 3600,
    });
    expect(harness.emailService.sendDestructiveActionOtpEmail).toHaveBeenCalledOnce();
    expect(harness.emailService.sendDestructiveActionOtpEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        action: DestructiveAction.RESET_RESTAURANT_DATA,
        code: expect.stringMatching(/^\d{6}$/),
      }),
    );
    expect(harness.rows[0].expiresAt.getTime() - harness.rows[0].generatedAt.getTime()).toBe(
      60 * 60 * 1000,
    );
    expect(harness.rows[0].deliveredAt).toBeInstanceOf(Date);
  });

  it('persists failed attempts and blocks the fifth incorrect code', async () => {
    const harness = createHarness();
    const code = '123456';
    const now = new Date();
    const row = {
      id: 'otp-1',
      ownerId: 'owner-id',
      action: DestructiveAction.DELETE_ACCOUNT,
      codeHash: (harness.service as any).hashDestructiveActionOtp(
        'owner-id',
        DestructiveAction.DELETE_ACCOUNT,
        code,
      ),
      generatedAt: now,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      deliveredAt: now,
      deliveryFailedAt: null,
      invalidatedAt: null,
      usedAt: null,
      blockedAt: null,
      failedAttempts: 0,
    } as DestructiveActionOtp;
    harness.rows.push(row);

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(
        harness.service.verifyDestructiveActionOtp(
          'owner-id',
          DestructiveAction.DELETE_ACCOUNT,
          '000000',
        ),
      ).rejects.toMatchObject({ response: { code: 'DESTRUCTIVE_OTP_INVALID' } });
      expect(row.failedAttempts).toBe(attempt);
    }

    await expect(
      harness.service.verifyDestructiveActionOtp(
        'owner-id',
        DestructiveAction.DELETE_ACCOUNT,
        '000000',
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(row.blockedAt).toBeInstanceOf(Date);
  });

  it('consumes a valid code once and keeps action isolation', async () => {
    const harness = createHarness();
    const code = '123456';
    const now = new Date();
    const row = {
      id: 'otp-1',
      ownerId: 'owner-id',
      action: DestructiveAction.DELETE_ACCOUNT,
      codeHash: (harness.service as any).hashDestructiveActionOtp(
        'owner-id',
        DestructiveAction.DELETE_ACCOUNT,
        code,
      ),
      generatedAt: now,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      deliveredAt: now,
      deliveryFailedAt: null,
      invalidatedAt: null,
      usedAt: null,
      blockedAt: null,
      failedAttempts: 0,
    } as DestructiveActionOtp;
    harness.rows.push(row);

    await expect(
      harness.service.verifyDestructiveActionOtp(
        'owner-id',
        DestructiveAction.RESET_RESTAURANT_DATA,
        code,
      ),
    ).rejects.toMatchObject({ response: { code: 'DESTRUCTIVE_OTP_INVALID' } });

    const otpId = await harness.service.verifyDestructiveActionOtp(
      'owner-id',
      DestructiveAction.DELETE_ACCOUNT,
      code,
    );
    await harness.service.consumeDestructiveActionOtp(
      harness.manager as any,
      'owner-id',
      DestructiveAction.DELETE_ACCOUNT,
      otpId,
      code,
    );

    expect(row.usedAt).toBeInstanceOf(Date);
    await expect(
      harness.service.consumeDestructiveActionOtp(
        harness.manager as any,
        'owner-id',
        DestructiveAction.DELETE_ACCOUNT,
        otpId,
        code,
      ),
    ).rejects.toMatchObject({ response: { code: 'DESTRUCTIVE_OTP_INVALID' } });
  });

  it('keeps the last delivered code usable when a newer code was not delivered', async () => {
    const harness = createHarness();
    const code = '123456';
    const now = new Date();
    const deliveredRow = {
      id: 'otp-delivered',
      ownerId: 'owner-id',
      action: DestructiveAction.DELETE_ACCOUNT,
      codeHash: (harness.service as any).hashDestructiveActionOtp(
        'owner-id',
        DestructiveAction.DELETE_ACCOUNT,
        code,
      ),
      generatedAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      deliveredAt: now,
      deliveryFailedAt: null,
      invalidatedAt: null,
      usedAt: null,
      blockedAt: null,
      failedAttempts: 0,
    } as DestructiveActionOtp;
    const undeliveredRow = {
      id: 'otp-undelivered',
      ownerId: deliveredRow.ownerId,
      generatedAt: now,
      codeHash: '0'.repeat(64),
      action: deliveredRow.action,
      expiresAt: deliveredRow.expiresAt,
      deliveredAt: null,
      deliveryFailedAt: now,
      invalidatedAt: null,
      usedAt: null,
      blockedAt: null,
      failedAttempts: 0,
    } as DestructiveActionOtp;
    harness.rows.push(deliveredRow, undeliveredRow);

    await expect(
      harness.service.verifyDestructiveActionOtp(
        'owner-id',
        DestructiveAction.DELETE_ACCOUNT,
        code,
      ),
    ).resolves.toBe(deliveredRow.id);
  });
});
