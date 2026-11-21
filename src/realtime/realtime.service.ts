import { Injectable, Logger } from '@nestjs/common';
import type { Namespace, Server, Socket } from 'socket.io';

export const REALTIME_EVENTS = {
  ACCOUNT_OPENED: 'account:opened',
  ACCOUNT_CLOSED: 'account:closed',
  ACCOUNT_UPDATED: 'account:updated',
  ORDER_CREATED: 'order:created',
  ORDER_UPDATED: 'order:updated',
  TABLE_UPDATED: 'table:updated',
  RESERVATION_UPDATED: 'reservation:updated',
  WAITER_CALLED: 'waiter:called',
  PRODUCT_CREATED: 'product:created',
  PRODUCT_UPDATED: 'product:updated',
  PRODUCT_ARCHIVED: 'product:archived',
  PRODUCT_RESTORED: 'product:restored',
  CATEGORY_CREATED: 'category:created',
  CATEGORY_UPDATED: 'category:updated',
  CATEGORY_ARCHIVED: 'category:archived',
  CATEGORY_RESTORED: 'category:restored',
  CATEGORY_ORDER_UPDATED: 'category:order-updated',
} as const;

type RealtimePayload = Record<string, unknown>;

@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | Namespace | null = null;

  attach(server: Server | Namespace) {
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

  disconnectRestaurantStaffAndGuests(restaurantId: string) {
    this.disconnectRestaurantSockets(restaurantId, false);
  }

  disconnectRestaurantConnections(restaurantId: string) {
    this.disconnectRestaurantSockets(restaurantId, true);
  }

  private disconnectRestaurantSockets(
    restaurantId: string,
    includeOwner: boolean,
  ) {
    try {
      for (const socket of this.connectedSockets()) {
        const identity = (
          socket as Socket & {
            data: {
              identity?: { type?: string; restaurantId?: string };
            };
          }
        ).data?.identity;

        if (
          identity?.restaurantId === restaurantId &&
          (includeOwner || identity.type !== 'owner')
        ) {
          try {
            socket.disconnect(true);
          } catch (error) {
            this.logDisconnectFailure(restaurantId, error);
          }
        }
      }
    } catch (error) {
      this.logDisconnectFailure(restaurantId, error);
    }
  }

  private connectedSockets(): Iterable<Socket> {
    if (!this.server) {
      return [];
    }

    const sockets = (this.server as { sockets?: unknown }).sockets;

    if (sockets instanceof Map) {
      return sockets.values() as Iterable<Socket>;
    }

    if (sockets && typeof sockets === 'object' && 'sockets' in sockets) {
      const namespaceSockets = (sockets as { sockets?: unknown }).sockets;
      if (namespaceSockets instanceof Map) {
        return namespaceSockets.values() as Iterable<Socket>;
      }
    }

    return [];
  }

  private logDisconnectFailure(restaurantId: string, error: unknown) {
    const details = error instanceof Error ? error.stack : String(error);
    this.logger.error(
      `No se pudieron desconectar todas las sesiones en tiempo real del restaurante ${restaurantId}.`,
      details,
    );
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
