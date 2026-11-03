import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { CloudinaryService } from './cloudinary.service.js';
import { User } from '../auth/entities/user.entity.js';
import { RestaurantsController } from './restaurants.controller.js';
import { Restaurant } from './entities/restaurant.entity.js';
import { RestaurantsService } from './restaurants.service.js';
import { MenuModule } from '../menu/menu.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Restaurant, User]),
    AuthModule,
    MenuModule,
  ],
  controllers: [RestaurantsController],
  providers: [RestaurantsService, CloudinaryService],
})
export class RestaurantsModule {}
