import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

export const REALTIME_EVENTS = {
  ACCOUNT_OPENED: 'account:opened',
  ACCOUNT_CLOSED: 'account:closed',
  ACCOUNT_UPDATED: 'account:updated',
  ORDER_CREATED: 'order:created',
  ORDER_UPDATED: 'order:updated',
  TABLE_UPDATED: 'table:updated',
  RESERVATION_UPDATED: 'reservation:updated',
  WAITER_CALLED: 'waiter:called',
} as const;

type RealtimePayload = Record<string, unknown>;

@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  attach(server: Server) {
    this.server = server;
  }

  emitToRestaurant(
    restaurantId: string,
    event: string,
    payload: RealtimePayload = {},
  ) {
    this.server
      ?.to(this.restaurantRoom(restaurantId))
      .emit(event, { restaurantId, ...payload });
  }

  emitToKitchen(
    restaurantId: string,
    event: string,
    payload: RealtimePayload = {},
  ) {
    this.server
      ?.to(this.kitchenRoom(restaurantId))
      .emit(event, { restaurantId, ...payload });
  }

  emitToWaiters(
    restaurantId: string,
    event: string,
    payload: RealtimePayload = {},
  ) {
    this.server
      ?.to(this.waitersRoom(restaurantId))
      .emit(event, { restaurantId, ...payload });
  }

  emitToAccount(
    accountId: string,
    event: string,
    payload: RealtimePayload = {},
  ) {
    this.server?.to(this.accountRoom(accountId)).emit(event, {
      accountId,
      ...payload,
    });
  }

  restaurantRoom(restaurantId: string) {
    return `restaurant:${restaurantId}`;
  }

  kitchenRoom(restaurantId: string) {
    return `${this.restaurantRoom(restaurantId)}:kitchen`;
  }

  waitersRoom(restaurantId: string) {
    return `${this.restaurantRoom(restaurantId)}:waiters`;
  }

  accountRoom(accountId: string) {
    return `account:${accountId}`;
  }
}
