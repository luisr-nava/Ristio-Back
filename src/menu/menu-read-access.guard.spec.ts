import { ExecutionContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { GuestJwtGuard } from '../guest-sessions/guest-jwt.guard.js';
import { QrAccessService } from '../guest-sessions/qr-access.service.js';
import { MenuReadAccessGuard } from './menu-read-access.guard.js';

type MenuRequest = {
  headers: { authorization?: string };
  method: string;
  query?: { qrToken?: string };
  guest?: {
    accountId: string;
    restaurantId: string;
    serviceLocationId: string;
  };
  restaurant?: { id: string };
  menuGuest?: boolean;
};

function contextFor(request: MenuRequest): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

function createGuard(options?: {
  guestCanActivate?: () => Promise<boolean>;
  ownerCanActivate?: () => boolean;
  qrContext?: { restaurant: { id: string } };
}) {
  const guestJwtGuard = {
    canActivate: vi.fn(options?.guestCanActivate ?? (async () => true)),
  } as unknown as GuestJwtGuard;
  const ownerJwtGuard = {
    canActivate: vi.fn(options?.ownerCanActivate ?? (() => true)),
  } as unknown as JwtAuthGuard;
  const onboardingGuard = {
    canActivate: vi.fn(() => true),
  } as unknown as OnboardingCompletedGuard;
  const restaurantOwnerGuard = {
    canActivate: vi.fn(() => true),
  } as unknown as RestaurantOwnerGuard;
  const qrAccessService = {
    resolveTable: vi
      .fn()
      .mockResolvedValue(
        options?.qrContext ?? { restaurant: { id: 'qr-restaurant-id' } },
      ),
  } as unknown as QrAccessService;

  return {
    guard: new MenuReadAccessGuard(
      guestJwtGuard,
      ownerJwtGuard,
      onboardingGuard,
      restaurantOwnerGuard,
      {} as DataSource,
      qrAccessService,
    ),
    guestJwtGuard,
    ownerJwtGuard,
    qrAccessService,
  };
}

describe('MenuReadAccessGuard', () => {
  it('allows a public GET only for the restaurant resolved from the QR token', async () => {
    const { guard, guestJwtGuard, qrAccessService } = createGuard();
    const request: MenuRequest = {
      headers: {},
      method: 'GET',
      query: { qrToken: 'valid-qr-token' },
    };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);

    expect(qrAccessService.resolveTable).toHaveBeenCalledWith('valid-qr-token');
    expect(guestJwtGuard.canActivate).not.toHaveBeenCalled();
    expect(request.restaurant).toEqual({ id: 'qr-restaurant-id' });
    expect(request.menuGuest).toBe(true);
  });

  it('does not grant QR access to write operations', async () => {
    const { guard, qrAccessService } = createGuard({
      ownerCanActivate: () => false,
    });
    const request: MenuRequest = {
      headers: {},
      method: 'POST',
      query: { qrToken: 'valid-qr-token' },
    };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(false);
    expect(qrAccessService.resolveTable).not.toHaveBeenCalled();
  });

  it('keeps the existing guest JWT path for menu reads', async () => {
    const request: MenuRequest = {
      headers: {
        authorization: `Bearer header.${Buffer.from(
          JSON.stringify({ type: 'GUEST' }),
        ).toString('base64url')}.signature`,
      },
      method: 'GET',
    };
    const { guard, guestJwtGuard, qrAccessService } = createGuard({
      guestCanActivate: async () => {
        request.guest = {
          accountId: 'account-id',
          restaurantId: 'guest-restaurant-id',
          serviceLocationId: 'table-id',
        };
        return true;
      },
    });
    const accountRepository = {
      findOneBy: vi.fn().mockResolvedValue({
        id: 'account-id',
        restaurantId: 'guest-restaurant-id',
      }),
    };
    const locationRepository = {
      findOneBy: vi.fn().mockResolvedValue({ id: 'account-location-id' }),
    };
    const dataSource = {
      getRepository: vi
        .fn()
        .mockReturnValueOnce(accountRepository)
        .mockReturnValueOnce(locationRepository),
    } as unknown as DataSource;
    const guestGuard = new MenuReadAccessGuard(
      guestJwtGuard,
      {
        canActivate: vi.fn(() => true),
      } as unknown as JwtAuthGuard,
      {
        canActivate: vi.fn(() => true),
      } as unknown as OnboardingCompletedGuard,
      {
        canActivate: vi.fn(() => true),
      } as unknown as RestaurantOwnerGuard,
      dataSource,
      qrAccessService,
    );

    await expect(guestGuard.canActivate(contextFor(request))).resolves.toBe(
      true,
    );

    expect(guestJwtGuard.canActivate).toHaveBeenCalledOnce();
    expect(qrAccessService.resolveTable).not.toHaveBeenCalled();
    expect(request.restaurant).toEqual({ id: 'guest-restaurant-id' });
    expect(request.menuGuest).toBe(true);
  });
});
