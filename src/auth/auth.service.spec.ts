import { ConflictException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { describe, expect, it, vi } from 'vitest';
import type { DataSource, EntityManager } from 'typeorm';
import { AuthService } from './auth.service.js';
import { AuthIdentity } from './entities/auth-identity.entity.js';
import { User } from './entities/user.entity.js';
import {
  RefreshTokenSession,
  RefreshTokenSubjectType,
} from './entities/refresh-token-session.entity.js';

function createUser(overrides: Partial<User> = {}): User {
  return {
    id: 'owner-1',
    fullName: 'Nombre original',
    email: 'owner@example.com',
    password: undefined,
    profileImage: undefined,
    isVerify: true,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createService(user: User, googleIdentity: AuthIdentity | null = null) {
  const authRepository = {
    findOne: vi.fn().mockResolvedValue(user),
    save: vi.fn().mockImplementation(async (value: User) => value),
  };
  const userRepository = {
    findOne: vi.fn().mockResolvedValue(user),
    save: vi.fn().mockImplementation(async (value: User) => value),
  };
  const identityRepository = {
    findOneBy: vi.fn().mockResolvedValue(googleIdentity),
  };
  const restaurantRepository = {
    findOne: vi.fn().mockResolvedValue(null),
  };
  const refreshQuery = {
    update: vi.fn(),
    set: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    execute: vi.fn().mockResolvedValue(undefined),
  };
  refreshQuery.update.mockReturnValue(refreshQuery);
  refreshQuery.set.mockReturnValue(refreshQuery);
  refreshQuery.where.mockReturnValue(refreshQuery);
  refreshQuery.andWhere.mockReturnValue(refreshQuery);
  const refreshRepository = {
    createQueryBuilder: vi.fn().mockReturnValue(refreshQuery),
  };
  const cloudinaryService = { removeRestaurantImage: vi.fn() };
  const restaurantDataCleanup = { deleteRestaurantData: vi.fn() };
  const manager = {
    getRepository: vi.fn((entity: unknown) => {
      if (entity === User) return userRepository;
      if (entity === AuthIdentity) return identityRepository;
      if (entity === RefreshTokenSession) return refreshRepository;
      return {};
    }),
  };
  const dataSource = {
    transaction: vi.fn(
      (callback: (transactionManager: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    ),
  };
  const service = new AuthService(
    authRepository as never,
    identityRepository as never,
    {} as never,
    {} as never,
    restaurantRepository as never,
    refreshRepository as never,
    dataSource as unknown as DataSource,
    { signAsync: vi.fn() } as never,
    {} as never,
    cloudinaryService as never,
    restaurantDataCleanup as never,
  );

  return {
    service,
    authRepository,
    userRepository,
    identityRepository,
    restaurantRepository,
    refreshQuery,
  };
}

describe('AuthService configuration operations', () => {
  it('exposes only whether the session has a local password', async () => {
    const googleOnly = createUser();
    const local = createUser({ password: 'bcrypt-hash' });

    const googleSession = await createService(googleOnly).service.getAuthenticatedSession(
      googleOnly,
    );
    const localSession = await createService(local).service.getAuthenticatedSession(
      local,
    );

    expect(googleSession.user).toMatchObject({ hasLocalPassword: false });
    expect(localSession.user).toMatchObject({ hasLocalPassword: true });
    expect(googleSession.user).not.toHaveProperty('password');
    expect(localSession.user).not.toHaveProperty('password');
  });

  it('updates only the profile resolved from the authenticated user id', async () => {
    const user = createUser();
    const { service, authRepository } = createService(user);

    const result = await service.updateAuthenticatedProfile('owner-1', {
      fullName: 'Nombre actualizado',
    });

    expect(authRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'owner-1' },
    });
    expect(user.fullName).toBe('Nombre actualizado');
    expect(result).toEqual({
      user: {
        id: 'owner-1',
        name: 'Nombre actualizado',
        email: 'owner@example.com',
        image: null,
        emailVerified: true,
        hasLocalPassword: false,
      },
    });
  });

  it('rejects an incorrect current password', async () => {
    const user = createUser({
      password: await bcrypt.hash('contraseña-actual', 4),
    });
    const { service } = createService(user);

    await expect(
      service.changeAuthenticatedPassword('owner-1', {
        currentPassword: 'incorrecta',
        newPassword: 'contraseña-nueva',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('changes a local password and revokes every owner refresh session', async () => {
    const previousHash = await bcrypt.hash('contraseña-actual', 4);
    const user = createUser({ password: previousHash });
    const { service, userRepository, refreshQuery } = createService(user);

    await expect(
      service.changeAuthenticatedPassword('owner-1', {
        currentPassword: 'contraseña-actual',
        newPassword: 'contraseña-nueva',
      }),
    ).resolves.toEqual({
      message: 'Contraseña actualizada. Iniciá sesión nuevamente.',
    });

    expect(userRepository.save).toHaveBeenCalledWith(user);
    expect(await bcrypt.compare('contraseña-nueva', user.password!)).toBe(true);
    expect(refreshQuery.where).toHaveBeenCalledWith(
      '"subjectType" = :subjectType',
      { subjectType: RefreshTokenSubjectType.OWNER },
    );
    expect(refreshQuery.execute).toHaveBeenCalledOnce();
  });

  it('rejects a password change for a Google-only account', async () => {
    const user = createUser();
    const googleIdentity = {
      userId: user.id,
      provider: 'google',
    } as AuthIdentity;
    const { service } = createService(user, googleIdentity);

    await expect(
      service.changeAuthenticatedPassword('owner-1', {
        currentPassword: 'sin-contraseña-local',
        newPassword: 'contraseña-nueva',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
