import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DELETE_ACCOUNT_CONFIRMATION } from './dto/delete-account.dto.js';
import { RealtimeService } from '../realtime/realtime.service.js';

describe('AuthController deleteMyAccount', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the successful deletion response when post-commit socket cleanup fails', async () => {
    const deleteAuthenticatedAccount = vi
      .fn()
      .mockResolvedValue({ restaurantId: 'restaurant-id' });
    const clearRefreshCookie = vi.fn();
    const authService = {
      deleteAuthenticatedAccount,
      clearRefreshCookie,
    } as unknown as AuthService;
    const disconnectRestaurantConnections = vi.fn(() => {
      throw new Error('Socket server unavailable');
    });
    const realtime = {
      disconnectRestaurantConnections,
    } as unknown as RealtimeService;
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const controller = new AuthController(authService, realtime);
    const dto = {
      confirmation: DELETE_ACCOUNT_CONFIRMATION,
      currentPassword: 'secret',
      otp: '123456',
    };

    await expect(
      controller.deleteMyAccount(
        { user: { id: 'owner-id' } } as any,
        dto,
        {} as any,
      ),
    ).resolves.toBeUndefined();

    expect(deleteAuthenticatedAccount).toHaveBeenCalledWith('owner-id', dto);
    expect(clearRefreshCookie).toHaveBeenCalledOnce();
    expect(disconnectRestaurantConnections).toHaveBeenCalledWith(
      'restaurant-id',
    );
    expect(logError).toHaveBeenCalledOnce();
  });
});
