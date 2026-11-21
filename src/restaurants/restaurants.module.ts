import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { User } from '../auth/entities/user.entity.js';
import { RestaurantsController } from './restaurants.controller.js';
import { Restaurant } from './entities/restaurant.entity.js';
import { RestaurantsService } from './restaurants.service.js';
import { MenuModule } from '../menu/menu.module.js';
import { CloudinaryModule } from './cloudinary.module.js';
import { RestaurantDataCleanupModule } from './restaurant-data-cleanup.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Restaurant, User]),
    AuthModule,
    MenuModule,
    CloudinaryModule,
    RestaurantDataCleanupModule,
  ],
  controllers: [RestaurantsController],
  providers: [RestaurantsService],
})
export class RestaurantsModule {}
