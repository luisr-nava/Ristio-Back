import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { firstValueFrom, isObservable } from 'rxjs';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { GuestJwtGuard } from '../guest-sessions/guest-jwt.guard.js';
import { QrAccessService } from '../guest-sessions/qr-access.service.js';
import {
  Account,
  AccountServiceType,
  AccountStatus,
} from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';

type MenuRequest = {
  headers: { authorization?: string };
  method: string;
  query?: { qrToken?: string };
  guest?: {
    accountId: string;
    restaurantId: string;
    serviceLocationId: string;
  };
  restaurant?: Restaurant;
  menuGuest?: boolean;
};

@Injectable()
export class MenuReadAccessGuard implements CanActivate {
  constructor(
    private readonly guestJwtGuard: GuestJwtGuard,
    private readonly ownerJwtGuard: JwtAuthGuard,
    private readonly onboardingCompletedGuard: OnboardingCompletedGuard,
    private readonly restaurantOwnerGuard: RestaurantOwnerGuard,
    private readonly dataSource: DataSource,
    private readonly qrAccessService: QrAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<MenuRequest>();

    if (this.hasGuestType(request.headers.authorization)) {
      if (request.method !== 'GET') {
        throw new UnauthorizedException('Sesión de cliente no autorizada.');
      }

      await this.guestJwtGuard.canActivate(context);
      const guest = request.guest;
      const account = guest
        ? await this.dataSource.getRepository(Account).findOneBy({
            id: guest.accountId,
            restaurantId: guest.restaurantId,
            serviceType: AccountServiceType.DINE_IN,
            status: AccountStatus.OPEN,
          })
        : null;
      const location =
        account && guest
          ? await this.dataSource.getRepository(AccountLocation).findOneBy({
              accountId: account.id,
              serviceLocationId: guest.serviceLocationId,
            })
          : null;

      if (!account || !location || !guest) {
        throw new UnauthorizedException(
          'Sesión de cliente inválida o vencida.',
        );
      }

      request.restaurant = { id: account.restaurantId } as Restaurant;
      request.menuGuest = true;
      return true;
    }

    if (request.method === 'GET' && request.query?.qrToken) {
      const { restaurant } = await this.qrAccessService.resolveTable(
        request.query.qrToken,
      );

      request.restaurant = { id: restaurant.id } as Restaurant;
      request.menuGuest = true;
      return true;
    }

    return (
      (await this.runGuard(this.ownerJwtGuard, context)) &&
      (await this.runGuard(this.onboardingCompletedGuard, context)) &&
      (await this.runGuard(this.restaurantOwnerGuard, context))
    );
  }

  private hasGuestType(authorization?: string): boolean {
    const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const payload = token?.split('.')[1];
    if (!payload) return false;

    try {
      return (
        JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).type ===
        'GUEST'
      );
    } catch {
      return false;
    }
  }

  private async runGuard(
    guard: CanActivate,
    context: ExecutionContext,
  ): Promise<boolean> {
    const result = guard.canActivate(context);
    return isObservable(result)
      ? firstValueFrom(result)
      : await Promise.resolve(result);
  }
}
