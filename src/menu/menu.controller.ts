import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom, isObservable } from 'rxjs';
import { User } from '../auth/entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { Employee, EmployeeRole } from '../employees/entities/employee.entity.js';
import { StaffJwtGuard } from '../employees/guards/staff-jwt.guard.js';
import {
  StaffRoles,
  StaffRolesGuard,
} from '../employees/guards/staff-roles.guard.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { ListCategoriesDto } from './dto/list-categories.dto.js';
import { UpdateCategoryOrderDto } from './dto/update-category-order.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { MenuService } from './menu.service.js';
import { MenuReadAccessGuard } from './menu-read-access.guard.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';

type RestaurantRequest = {
  method: string;
  user?: User;
  restaurant?: Restaurant;
  staff?: {
    employee: Employee;
    restaurant: Restaurant;
  };
  menuGuest?: boolean;
};

@Injectable()
export class OwnerGuestOrWaiterMenuReadGuard implements CanActivate {
  constructor(
    private readonly menuReadAccessGuard: MenuReadAccessGuard,
    private readonly staffJwtGuard: StaffJwtGuard,
    private readonly staffRolesGuard: StaffRolesGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RestaurantRequest>();

    try {
      return await this.runGuard(this.menuReadAccessGuard, context);
    } catch (error) {
      if (
        request.method !== 'GET' ||
        !(error instanceof UnauthorizedException)
      ) {
        throw error;
      }
    }

    await this.runGuard(this.staffJwtGuard, context);
    await this.runGuard(this.staffRolesGuard, context);
    request.restaurant = request.staff!.restaurant;
    return true;
  }

  private async runGuard(
    guard: CanActivate,
    context: ExecutionContext,
  ): Promise<boolean> {
    const result = guard.canActivate(context);
    return isObservable(result)
      ? firstValueFrom(result)
      : await Promise.resolve(result);
  }
}

@Controller('menu/categories')
@StaffRoles(EmployeeRole.WAITER)
@UseGuards(OwnerGuestOrWaiterMenuReadGuard)
export class MenuController {
  constructor(
    private readonly menuService: MenuService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  list(@Req() request: RestaurantRequest, @Query() query: ListCategoriesDto) {
    return this.menuService.listCategories(
      request.restaurant!.id,
      query,
      request.menuGuest === true,
    );
  }

  @Post()
  create(@Req() request: RestaurantRequest, @Body() dto: CreateCategoryDto) {
    return this.menuService
      .createCategory(request.restaurant!.id, dto)
      .then((category) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.CATEGORY_CREATED,
          { action: 'created', category },
        );
        return category;
      });
  }

  @Put('order')
  updateOrder(
    @Req() request: RestaurantRequest,
    @Body() dto: UpdateCategoryOrderDto,
  ) {
    return this.menuService
      .updateCategoryOrder(request.restaurant!.id, dto)
      .then((categories) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.CATEGORY_ORDER_UPDATED,
          { action: 'order-updated', categories },
        );
        return categories;
      });
  }

  @Patch(':id')
  update(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.menuService
      .updateCategory(request.restaurant!.id, id, dto)
      .then((category) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.CATEGORY_UPDATED,
          { action: 'updated', category },
        );
        return category;
      });
  }

  @Delete(':id')
  archive(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService
      .archiveCategory(request.restaurant!.id, id, request.user!.id)
      .then((category) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.CATEGORY_ARCHIVED,
          { action: 'archived', category },
        );
        return category;
      });
  }

  @Post(':id/restore')
  restore(
    @Req() request: RestaurantRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.menuService
      .restoreCategory(request.restaurant!.id, id)
      .then((category) => {
        this.realtime.emitToRestaurant(
          request.restaurant!.id,
          REALTIME_EVENTS.CATEGORY_RESTORED,
          { action: 'restored', category },
        );
        return category;
      });
  }
}
