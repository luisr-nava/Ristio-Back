import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { Category } from './entities/category.entity.js';
import { Product } from './entities/product.entity.js';
import { ProductDeletion } from './entities/product-deletion.entity.js';
import { MenuController } from './menu.controller.js';
import { ProductsController } from './products.controller.js';
import { MenuService } from './menu.service.js';
import { CloudinaryService } from '../restaurants/cloudinary.service.js';
import { GuestSessionsModule } from '../guest-sessions/guest-sessions.module.js';
import { EmployeesModule } from '../employees/employees.module.js';
import { MenuReadAccessGuard } from './menu-read-access.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { OwnerGuestOrWaiterMenuReadGuard } from './menu.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Category, Product, ProductDeletion]),
    AuthModule,
    GuestSessionsModule,
    EmployeesModule,
  ],
  controllers: [MenuController, ProductsController],
  providers: [
    MenuService,
    CloudinaryService,
    JwtAuthGuard,
    MenuReadAccessGuard,
    OwnerGuestOrWaiterMenuReadGuard,
  ],
  exports: [MenuService],
})
export class MenuModule {}
