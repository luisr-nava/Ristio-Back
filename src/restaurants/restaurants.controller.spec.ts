import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESET_RESTAURANT_DATA_CONFIRMATION } from './dto/reset-restaurant-data.dto.js';
import { RestaurantsController } from './restaurants.controller.js';
import { RestaurantsService } from './restaurants.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';

describe('RestaurantsController resetMineData', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the successful reset response when post-commit socket cleanup fails', async () => {
    const resetDataForOwner = vi.fn().mockResolvedValue(undefined);
    const service = {
      resetDataForOwner,
    } as unknown as RestaurantsService;
    const disconnectRestaurantStaffAndGuests = vi.fn(() => {
      throw new Error('Socket server unavailable');
    });
    const realtime = {
      disconnectRestaurantStaffAndGuests,
    } as unknown as RealtimeService;
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const controller = new RestaurantsController(service, realtime);
    const request = {
      user: { id: 'owner-id' },
      restaurant: { id: 'restaurant-id' },
    } as any;
    const dto = { confirmation: RESET_RESTAURANT_DATA_CONFIRMATION };

    await expect(
      controller.resetMineData(request, dto),
    ).resolves.toBeUndefined();

    expect(resetDataForOwner).toHaveBeenCalledWith(
      'owner-id',
      'restaurant-id',
      dto,
    );
    expect(disconnectRestaurantStaffAndGuests).toHaveBeenCalledWith(
      'restaurant-id',
    );
    expect(logError).toHaveBeenCalledOnce();
  });
});
