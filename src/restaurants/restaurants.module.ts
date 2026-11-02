import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { CloudinaryService } from './cloudinary.service.js';
import { User } from '../auth/entities/user.entity.js';
import { RestaurantsController } from './restaurants.controller.js';
import { Restaurant } from './entities/restaurant.entity.js';
import { RestaurantsService } from './restaurants.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Restaurant, User]), AuthModule],
  controllers: [RestaurantsController],
  providers: [RestaurantsService, CloudinaryService],
})
export class RestaurantsModule {}
