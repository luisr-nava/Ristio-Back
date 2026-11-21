import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { describe, expect, it, vi } from 'vitest';
import { DataSource } from 'typeorm';
import { AuthService } from './auth.service.js';
import { DELETE_ACCOUNT_CONFIRMATION } from './dto/delete-account.dto.js';
import { AuthIdentity } from './entities/auth-identity.entity.js';
import { EmailVerificationToken } from './entities/email-verification-token.entity.js';
import { PasswordResetToken } from './entities/password-reset-token.entity.js';
import { RefreshTokenSession } from './entities/refresh-token-session.entity.js';
import { User } from './entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';

function createService(
  options: { password?: string; googleSub?: string } = {},
) {
  const user = {
    id: 'owner-id',
    email: 'owner@example.com',
    isActive: true,
    password: options.password,
  } as User;
  const restaurant = {
    id: 'restaurant-id',
    ownerId: user.id,
    imagePublicId: 'ristio/restaurants/restaurant-id/logo',
  } as Restaurant;
  const repositories = new Map<unknown, any>();
  const userRepository = {
    findOne: vi.fn().mockResolvedValue(user),
    delete: vi.fn(),
  };
  const identityRepository = {
    findBy: vi.fn().mockResolvedValue(
      options.googleSub
        ? [
            {
              userId: user.id,
              provider: 'google',
              providerUserId: options.googleSub,
            },
          ]
        : [],
    ),
    delete: vi.fn(),
  };
  const restaurantRepository = {
    findOne: vi.fn().mockResolvedValue(restaurant),
    delete: vi.fn(),
  };
  const deleteRepository = { delete: vi.fn() };
  repositories.set(User, userRepository);
  repositories.set(AuthIdentity, identityRepository);
  repositories.set(Restaurant, restaurantRepository);
  repositories.set(RefreshTokenSession, deleteRepository);
  repositories.set(EmailVerificationToken, deleteRepository);
  repositories.set(PasswordResetToken, deleteRepository);
  const manager = {
    getRepository: (entity: unknown) => repositories.get(entity),
  };
  const dataSource = {
    transaction: (work: (manager: typeof manager) => Promise<unknown>) =>
      work(manager),
  } as unknown as DataSource;
  const cleanup = {
    deleteRestaurantData: vi.fn().mockResolvedValue({ imagePublicIds: [] }),
  };
  const cloudinary = { removeRestaurantImage: vi.fn().mockResolvedValue(true) };
  const service = new AuthService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    dataSource,
    {} as any,
    {} as any,
    cloudinary as any,
    cleanup as any,
  );

  vi.spyOn(service, 'verifyDestructiveActionOtp').mockResolvedValue('otp-id');
  vi.spyOn(service, 'consumeDestructiveActionOtp').mockResolvedValue();

  return { service, userRepository, identityRepository, cleanup, cloudinary };
}

describe('AuthService deleteAuthenticatedAccount', () => {
  it('deletes a local account only after verifying its current password', async () => {
    const password = await bcrypt.hash('contraseña-actual', 4);
    const { service, userRepository, cleanup, cloudinary } = createService({
      password,
    });

    await expect(
      service.deleteAuthenticatedAccount('owner-id', {
        confirmation: DELETE_ACCOUNT_CONFIRMATION,
        currentPassword: 'contraseña-actual',
        otp: '123456',
      }),
    ).resolves.toEqual({ restaurantId: 'restaurant-id' });

    expect(cleanup.deleteRestaurantData).toHaveBeenCalledOnce();
    expect(userRepository.delete).toHaveBeenCalledWith({ id: 'owner-id' });
    expect(cloudinary.removeRestaurantImage).toHaveBeenCalledWith(
      'restaurant-id',
      'ristio/restaurants/restaurant-id/logo',
    );
  });

  it('rejects a wrong local password without deleting data', async () => {
    const password = await bcrypt.hash('contraseña-actual', 4);
    const { service, cleanup } = createService({ password });

    await expect(
      service.deleteAuthenticatedAccount('owner-id', {
        confirmation: DELETE_ACCOUNT_CONFIRMATION,
        currentPassword: 'incorrecta',
        otp: '123456',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(cleanup.deleteRestaurantData).not.toHaveBeenCalled();
  });

  it('deletes a Google-only account after verifying the OTP', async () => {
    const { service, cleanup } = createService({ googleSub: 'linked-google-sub' });
    await service.deleteAuthenticatedAccount('owner-id', {
      confirmation: DELETE_ACCOUNT_CONFIRMATION,
      otp: '123456',
    });

    expect(cleanup.deleteRestaurantData).toHaveBeenCalledOnce();
  });

  it('requires the local password only for accounts that have one', async () => {
    const local = createService({ password: await bcrypt.hash('secret', 4) });
    await expect(
      local.service.deleteAuthenticatedAccount('owner-id', {
        confirmation: DELETE_ACCOUNT_CONFIRMATION,
        otp: '123456',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires an explicit confirmation before opening the deletion transaction', async () => {
    const { service, cleanup } = createService({
      password: await bcrypt.hash('secret', 4),
    });

    await expect(
      service.deleteAuthenticatedAccount('owner-id', {
        confirmation: 'DELETE EVERYTHING',
        currentPassword: 'secret',
        otp: '123456',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cleanup.deleteRestaurantData).not.toHaveBeenCalled();
  });

});
