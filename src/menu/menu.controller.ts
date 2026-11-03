import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { User } from '../auth/entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { ListCategoriesDto } from './dto/list-categories.dto.js';
import { UpdateCategoryOrderDto } from './dto/update-category-order.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { MenuService } from './menu.service.js';

type RestaurantRequest = { user: User; restaurant?: Restaurant };

@Controller('menu/categories')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class MenuController {
  constructor(private readonly menuService: MenuService) {}

  @Get()
  list(@Req() request: RestaurantRequest, @Query() query: ListCategoriesDto) {
    return this.menuService.listCategories(request.restaurant!.id, query);
  }

  @Post()
  create(@Req() request: RestaurantRequest, @Body() dto: CreateCategoryDto) {
    return this.menuService.createCategory(request.restaurant!.id, dto);
  }

  @Put('order')
  updateOrder(
    @Req() request: RestaurantRequest,
    @Body() dto: UpdateCategoryOrderDto,
  ) {
    return this.menuService.updateCategoryOrder(request.restaurant!.id, dto);
  }

  @Patch(':id')
  update(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.menuService.updateCategory(request.restaurant!.id, id, dto);
  }

  @Delete(':id')
  archive(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService.archiveCategory(
      request.restaurant!.id,
      id,
      request.user.id,
    );
  }

  @Post(':id/restore')
  restore(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService.restoreCategory(request.restaurant!.id, id);
  }
}
