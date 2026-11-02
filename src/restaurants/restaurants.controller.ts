import {
  Body,
  Controller,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { User } from '../auth/entities/user.entity.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CreateRestaurantDto } from './dto/create-restaurant.dto.js';
import { RestaurantsService } from './restaurants.service.js';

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
}
