import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

describe('DashboardController', () => {
  it('uses the authenticated restaurant and requires the owner dashboard guards', () => {
    const get = vi.fn();
    const controller = new DashboardController({
      get,
    } as unknown as DashboardService);

    void controller.get(
      { restaurant: { id: 'restaurant-1' } },
      {
        date: '2026-11-11',
      },
    );

    expect(get).toHaveBeenCalledWith('restaurant-1', { date: '2026-11-11' });
    expect(Reflect.getMetadata(GUARDS_METADATA, DashboardController)).toEqual([
      JwtAuthGuard,
      OnboardingCompletedGuard,
      RestaurantOwnerGuard,
    ]);
  });
});
