import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Restaurant } from '../../restaurants/entities/restaurant.entity.js';
import { User } from '../entities/user.entity.js';

type AuthenticatedRequest = {
  user?: User;
  restaurant?: Restaurant;
};

@Injectable()
export class OnboardingCompletedGuard implements CanActivate {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Restaurant)
    private readonly restaurantRepository: Repository<Restaurant>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = request.user?.id;
    if (!userId) {
      throw new UnauthorizedException('Usuario no autenticado.');
    }

    const user = await this.userRepository.findOneBy({ id: userId });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Usuario no autorizado.');
    }

    const restaurant =
      request.restaurant ??
      (await this.restaurantRepository.findOne({
        where: { ownerId: user.id },
      }));
    if (!restaurant || !user.isVerify) {
      throw new ForbiddenException({
        code: 'ONBOARDING_NOT_COMPLETED',
        message: 'Debés completar el registro para continuar.',
      });
    }

    request.restaurant = restaurant;
    return true;
  }
}
