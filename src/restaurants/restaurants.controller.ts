import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { User } from '../auth/entities/user.entity.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { CreateRestaurantDto } from './dto/create-restaurant.dto.js';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto.js';
import { RestaurantsService } from './restaurants.service.js';
import { Restaurant } from './entities/restaurant.entity.js';

@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly restaurantsService: RestaurantsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  create(
    @Req() request: { user: User },
    @Body() createRestaurantDto: CreateRestaurantDto,
    @UploadedFile()
    image?: {
      buffer: Buffer;
      size: number;
    },
  ) {
    return this.restaurantsService.createForOwner(
      request.user.id,
      createRestaurantDto,
      image,
    );
  }

  @Get('me')
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  getMine(@Req() request: { user: User; restaurant?: Restaurant }) {
    return this.restaurantsService.getForOwner(
      request.user.id,
      request.restaurant,
    );
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  updateMine(
    @Req() request: { user: User; restaurant?: Restaurant },
    @Body() updateRestaurantDto: UpdateRestaurantDto,
    @UploadedFile()
    image?: {
      buffer: Buffer;
      size: number;
    },
  ) {
    return this.restaurantsService.updateForOwner(
      request.user.id,
      updateRestaurantDto,
      image,
      request.restaurant,
    );
  }
}
