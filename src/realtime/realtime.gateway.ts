import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { InjectRepository } from '@nestjs/typeorm';
import type { Namespace, Server, Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { envs } from '../config/envs.js';
import { User } from '../auth/entities/user.entity.js';
import {
  Employee,
  EmployeeRole,
} from '../employees/entities/employee.entity.js';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { RealtimeService } from './realtime.service.js';

type SocketIdentity =
  | { type: 'owner'; restaurantId: string; userId: string }
  | {
      type: 'staff';
      restaurantId: string;
      employeeId: string;
      role: EmployeeRole;
    }
  | {
      type: 'guest';
      restaurantId: string;
      accountId: string;
      serviceLocationId: string;
    };

type TokenPayload = {
  sub?: string;
  type?: string;
  restaurantId?: string;
  accountId?: string;
  serviceLocationId?: string;
  tokenVersion?: number;
};

type AuthenticatedSocket = Socket & {
  data: { identity?: SocketIdentity };
};

const allowedOrigins = [
  envs.frontendUrl,
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:5173',
].filter(
  (origin, index, values): origin is string =>
    Boolean(origin) && values.indexOf(origin) === index,
);

@Injectable()
@WebSocketGateway({
  namespace: '/realtime',
  cors: { origin: allowedOrigins, credentials: true },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  private server!: Server | Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly realtime: RealtimeService,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Employee)
    private readonly employees: Repository<Employee>,
    @InjectRepository(Account)
    private readonly accounts: Repository<Account>,
    @InjectRepository(AccountLocation)
    private readonly accountLocations: Repository<AccountLocation>,
  ) {}

  afterInit(server: Server | Namespace) {
    this.server = server;
    this.realtime.attach(server);
  }

  async handleConnection(rawSocket: Socket) {
    const socket = rawSocket as AuthenticatedSocket;

    try {
      const identity = await this.authenticate(socket);
      socket.data.identity = identity;

      if (identity.type === 'guest') {
        await socket.join(this.realtime.accountRoom(identity.accountId));
        return;
      }

      await socket.join(this.realtime.restaurantRoom(identity.restaurantId));

      if (identity.type === 'owner' || identity.role === EmployeeRole.KITCHEN) {
        await socket.join(this.realtime.kitchenRoom(identity.restaurantId));
      }

      if (identity.type === 'owner' || identity.role === EmployeeRole.WAITER) {
        await socket.join(this.realtime.waitersRoom(identity.restaurantId));
      }
    } catch {
      socket.disconnect(true);
    }
  }

  handleDisconnect(_socket: Socket) {
    // Socket.IO removes the socket from all rooms automatically.
  }

  private async authenticate(
    socket: AuthenticatedSocket,
  ): Promise<SocketIdentity> {
    const token = this.readToken(socket);
    const payload = await this.jwt.verifyAsync<TokenPayload>(token, {
      secret: envs.jwtSecret,
    });

    if (payload.type === 'staff') {
      if (!payload.sub || !payload.restaurantId)
        throw new Error('Invalid staff token');

      const employee = await this.employees.findOne({
        where: {
          id: payload.sub,
          restaurantId: payload.restaurantId,
          tokenVersion: payload.tokenVersion,
        },
      });

      if (!employee || !employee.isActive || employee.deletedAt) {
        throw new Error('Inactive staff');
      }

      return {
        type: 'staff',
        restaurantId: employee.restaurantId,
        employeeId: employee.id,
        role: employee.role,
      };
    }

    if (payload.type === 'GUEST') {
      if (
        !payload.accountId ||
        !payload.restaurantId ||
        !payload.serviceLocationId
      ) {
        throw new Error('Invalid guest token');
      }

      const account = await this.accounts.findOne({
        where: {
          id: payload.accountId,
          restaurantId: payload.restaurantId,
          status: AccountStatus.OPEN,
        },
      });
      const location = account
        ? await this.accountLocations.findOneBy({
            accountId: account.id,
            serviceLocationId: payload.serviceLocationId,
          })
        : null;

      if (!account || !location) throw new Error('Invalid guest account');

      return {
        type: 'guest',
        restaurantId: account.restaurantId,
        accountId: account.id,
        serviceLocationId: payload.serviceLocationId,
      };
    }

    if (!payload.sub) throw new Error('Invalid owner token');

    const user = await this.users.findOneBy({ id: payload.sub });
    const restaurant = user
      ? await this.users.manager.getRepository(Restaurant).findOneBy({
          ownerId: user.id,
        })
      : null;

    if (!user || !user.isActive || !user.isVerify || !restaurant) {
      throw new Error('Invalid owner session');
    }

    return { type: 'owner', userId: user.id, restaurantId: restaurant.id };
  }

  private readToken(socket: AuthenticatedSocket) {
    const authToken = socket.handshake.auth?.token;
    const header = socket.handshake.headers.authorization;
    const token = typeof authToken === 'string' ? authToken : header;

    if (!token) throw new Error('Missing token');
    return token.replace(/^Bearer\s+/i, '');
  }
}
