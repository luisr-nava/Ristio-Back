import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { RestaurantOwnerGuard } from './restaurant-owner.guard.js';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';

describe('RestaurantOwnerGuard', () => {
  it('rejects an owner attempting to operate on another restaurant', async () => {
    const restaurantRepository = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const guard = new RestaurantOwnerGuard(
      restaurantRepository as unknown as Repository<Restaurant>,
    );
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'owner-1' },
          params: { restaurantId: 'restaurant-2' },
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(restaurantRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'restaurant-2', ownerId: 'owner-1' },
    });
  });
});
