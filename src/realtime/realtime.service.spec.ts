import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RealtimeService } from './realtime.service.js';

describe('RealtimeService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing before Socket.IO is initialized or when no clients are connected', () => {
    const realtime = new RealtimeService();

    expect(() =>
      realtime.disconnectRestaurantStaffAndGuests('restaurant-one'),
    ).not.toThrow();

    realtime.attach({ sockets: new Map() } as any);

    expect(() =>
      realtime.disconnectRestaurantStaffAndGuests('restaurant-one'),
    ).not.toThrow();
  });

  it('disconnects only staff and guests of the reset restaurant from the root server', () => {
    const owner = {
      data: { identity: { type: 'owner', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const staff = {
      data: { identity: { type: 'staff', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const guest = {
      data: { identity: { type: 'guest', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const otherRestaurantStaff = {
      data: { identity: { type: 'staff', restaurantId: 'restaurant-two' } },
      disconnect: vi.fn(),
    };
    const realtime = new RealtimeService();

    realtime.attach({
      sockets: {
        sockets: new Map([
          ['owner', owner],
          ['staff', staff],
          ['guest', guest],
          ['other', otherRestaurantStaff],
        ]),
      },
    } as any);
    realtime.disconnectRestaurantStaffAndGuests('restaurant-one');

    expect(owner.disconnect).not.toHaveBeenCalled();
    expect(staff.disconnect).toHaveBeenCalledWith(true);
    expect(guest.disconnect).toHaveBeenCalledWith(true);
    expect(otherRestaurantStaff.disconnect).not.toHaveBeenCalled();
  });

  it('supports the namespace socket map configured by the realtime gateway', () => {
    const staff = {
      data: { identity: { type: 'staff', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const guest = {
      data: { identity: { type: 'guest', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const owner = {
      data: { identity: { type: 'owner', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const realtime = new RealtimeService();

    realtime.attach({
      sockets: new Map([
        ['staff', staff],
        ['guest', guest],
        ['owner', owner],
      ]),
    } as any);
    realtime.disconnectRestaurantStaffAndGuests('restaurant-one');

    expect(staff.disconnect).toHaveBeenCalledWith(true);
    expect(guest.disconnect).toHaveBeenCalledWith(true);
    expect(owner.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects the owner too when an account is permanently deleted', () => {
    const owner = {
      data: { identity: { type: 'owner', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const staff = {
      data: { identity: { type: 'staff', restaurantId: 'restaurant-one' } },
      disconnect: vi.fn(),
    };
    const otherOwner = {
      data: { identity: { type: 'owner', restaurantId: 'restaurant-two' } },
      disconnect: vi.fn(),
    };
    const realtime = new RealtimeService();

    realtime.attach({
      sockets: new Map([
        ['owner', owner],
        ['staff', staff],
        ['other-owner', otherOwner],
      ]),
    } as any);
    realtime.disconnectRestaurantConnections('restaurant-one');

    expect(owner.disconnect).toHaveBeenCalledWith(true);
    expect(staff.disconnect).toHaveBeenCalledWith(true);
    expect(otherOwner.disconnect).not.toHaveBeenCalled();
  });

  it('logs a disconnect failure without propagating it to the reset endpoint', () => {
    const logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const realtime = new RealtimeService();

    realtime.attach({
      sockets: new Map([
        [
          'staff',
          {
            data: {
              identity: { type: 'staff', restaurantId: 'restaurant-one' },
            },
            disconnect: vi.fn(() => {
              throw new Error('Socket transport unavailable');
            }),
          },
        ],
      ]),
    } as any);

    expect(() =>
      realtime.disconnectRestaurantStaffAndGuests('restaurant-one'),
    ).not.toThrow();
    expect(logError).toHaveBeenCalledOnce();
  });
});
