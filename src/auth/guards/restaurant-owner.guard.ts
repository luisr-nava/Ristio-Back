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
  params?: Record<string, string | undefined>;
};

@Injectable()
export class RestaurantOwnerGuard implements CanActivate {
  constructor(
    @InjectRepository(Restaurant)
    private readonly restaurantRepository: Repository<Restaurant>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = request.user?.id;
    if (!userId) {
      throw new UnauthorizedException('Usuario no autenticado.');
    }

    const restaurantId = request.params?.restaurantId;
    const alreadyAuthorizedRestaurant = request.restaurant;
    const restaurant =
      alreadyAuthorizedRestaurant &&
      alreadyAuthorizedRestaurant.ownerId === userId &&
      (!restaurantId || alreadyAuthorizedRestaurant.id === restaurantId)
        ? alreadyAuthorizedRestaurant
        : restaurantId
          ? await this.restaurantRepository.findOne({
              where: { id: restaurantId, ownerId: userId },
            })
          : await this.restaurantRepository.findOne({
              where: { ownerId: userId },
            });

    if (!restaurant) {
      throw new ForbiddenException({
        code: 'RESTAURANT_ACCESS_DENIED',
        message: 'No tenés autorización para operar sobre este restaurante.',
      });
    }

    request.restaurant = restaurant;
    return true;
  }
}
