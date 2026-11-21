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
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { User } from '../auth/entities/user.entity.js';
import { EmployeeRole } from '../employees/entities/employee.entity.js';
import { StaffRoles } from '../employees/guards/staff-roles.guard.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { ListProductsDto } from './dto/list-products.dto.js';
import { UpdateProductDto } from './dto/update-product.dto.js';
import { PermanentDeleteProductDto } from './dto/permanent-delete-product.dto.js';
import { MenuService } from './menu.service.js';
import { OwnerGuestOrWaiterMenuReadGuard } from './menu.controller.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';
type RestaurantRequest = {
  user?: User;
  restaurant?: Restaurant;
  menuGuest?: boolean;
};
@Controller('menu/products')
@StaffRoles(EmployeeRole.WAITER)
@UseGuards(OwnerGuestOrWaiterMenuReadGuard)
export class ProductsController {
  constructor(
    private readonly menuService: MenuService,
    private readonly realtime: RealtimeService,
  ) {}
  @Get() list(
    @Req() request: RestaurantRequest,
    @Query() query: ListProductsDto,
  ) {
    return this.menuService.listProducts(
      request.restaurant!.id,
      query,
      request.menuGuest === true,
    );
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
    return this.menuService
      .createProduct(request.restaurant!.id, dto, image)
      .then((product) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.PRODUCT_CREATED,
          { action: 'created', product },
        );
        return product;
      });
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
    return this.menuService
      .updateProduct(request.restaurant!.id, id, dto, image)
      .then((result) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.PRODUCT_UPDATED,
          { action: 'updated', product: result.product },
        );
        return result;
      });
  }
  @Delete(':id') archive(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService
      .archiveProduct(request.restaurant!.id, id, request.user!.id)
      .then((product) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.PRODUCT_ARCHIVED,
          { action: 'archived', product: { ...product, deletedBy: undefined } },
        );
        return product;
      });
  }
  @Post(':id/restore') restore(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService
      .restoreProduct(request.restaurant!.id, id)
      .then((product) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.PRODUCT_RESTORED,
          { action: 'restored', product },
        );
        return product;
      });
  }
  @Delete(':id/permanent') permanent(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: PermanentDeleteProductDto,
  ) {
    return this.menuService.permanentlyDeleteProduct(
      request.restaurant!.id,
      id,
      request.user!.id,
      dto.confirm,
    );
  }
}
