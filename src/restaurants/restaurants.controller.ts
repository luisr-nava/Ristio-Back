import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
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
import { ResetRestaurantDataDto } from './dto/reset-restaurant-data.dto.js';
import { RealtimeService } from '../realtime/realtime.service.js';

@Controller('restaurants')
export class RestaurantsController {
  private readonly logger = new Logger(RestaurantsController.name);

  constructor(
    private readonly restaurantsService: RestaurantsService,
    private readonly realtime: RealtimeService,
  ) {}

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

  @Post('me/reset-data')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
  async resetMineData(
    @Req() request: { user: User; restaurant: Restaurant },
    @Body() dto: ResetRestaurantDataDto,
  ) {
    await this.restaurantsService.resetDataForOwner(
      request.user.id,
      request.restaurant.id,
      dto,
    );
    try {
      this.realtime.disconnectRestaurantStaffAndGuests(request.restaurant.id);
    } catch (error) {
      const details = error instanceof Error ? error.stack : String(error);
      this.logger.error(
        `Los datos del restaurante ${request.restaurant.id} se limpiaron, pero no se pudieron desconectar todas las sesiones en tiempo real.`,
        details,
      );
    }
  }
}
