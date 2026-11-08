import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Account, AccountStatus } from '../orders/entities/account.entity.js';
import { DataSource } from 'typeorm';
import { envs } from '../config/envs.js';
@Injectable()
export class GuestJwtGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly ds: DataSource,
  ) {}
  async canActivate(context: ExecutionContext) {
    try {
      const r = context.switchToHttp().getRequest();
      const p = await this.jwt.verifyAsync<any>(
        r.headers.authorization?.replace(/^Bearer\s+/, ''),
        { secret: envs.jwtSecret },
      );
      const a = await this.ds.getRepository(Account).findOneBy({
        id: p.accountId,
        restaurantId: p.restaurantId,
        status: AccountStatus.OPEN,
      });
      if (p.type !== 'GUEST' || !p.serviceLocationId || !a) throw new Error();
      r.guest = p;
      return true;
    } catch {
      throw new UnauthorizedException('Sesión de cliente inválida o vencida.');
    }
  }
}
