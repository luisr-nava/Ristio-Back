import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from '../auth/guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from '../auth/guards/restaurant-owner.guard.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { User } from '../auth/entities/user.entity.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { ListProductsDto } from './dto/list-products.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { PermanentDeleteProductDto } from './dto/permanent-delete-product.dto.js';
import { MenuService } from './menu.service.js';
type RestaurantRequest = { user: User; restaurant?: Restaurant };
@Controller('menu/products')
@UseGuards(JwtAuthGuard, OnboardingCompletedGuard, RestaurantOwnerGuard)
export class ProductsController {
  constructor(private readonly menuService: MenuService) {}
  @Get() list(
    @Req() request: RestaurantRequest,
    @Query() query: ListProductsDto,
  ) {
    return this.menuService.listProducts(request.restaurant!.id, query);
  }
  @Post()
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  create(
    @Req() request: RestaurantRequest,
    @Body() dto: CreateProductDto,
    @UploadedFile() image?: { buffer: Buffer; size: number },
  ) {
    return this.menuService.createProduct(request.restaurant!.id, dto, image);
  }
  @Patch(':id')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  update(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateProductDto,
    @UploadedFile() image?: { buffer: Buffer; size: number },
  ) {
    return this.menuService.updateProduct(
      request.restaurant!.id,
      id,
      dto,
      image,
    );
  }
  @Delete(':id') archive(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService.archiveProduct(
      request.restaurant!.id,
      id,
      request.user.id,
    );
  }
  @Post(':id/restore') restore(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService.restoreProduct(request.restaurant!.id, id);
  }
  @Delete(':id/permanent') permanent(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: PermanentDeleteProductDto,
  ) {
    return this.menuService.permanentlyDeleteProduct(
      request.restaurant!.id,
      id,
      request.user.id,
      dto.confirm,
    );
  }
}
