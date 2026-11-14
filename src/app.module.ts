import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module.js';
import { RestaurantsModule } from './restaurants/restaurants.module.js';
import { MenuModule } from './menu/menu.module.js';
import { EmployeesModule } from './employees/employees.module.js';
import { FloorsModule } from './floors/floors.module.js';
import { ServiceLocationsModule } from './service-locations/service-locations.module.js';
import { TableGroupsModule } from './table-groups/table-groups.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { GuestSessionsModule } from './guest-sessions/guest-sessions.module.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { typeORMConfig } from './config/typeorm.config.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: typeORMConfig,
    }),
    ScheduleModule.forRoot(),
    AuthModule,
    MenuModule,
    EmployeesModule,
    FloorsModule,
    ServiceLocationsModule,
    TableGroupsModule,
    OrdersModule,
    GuestSessionsModule,
    ReservationsModule,
    ReportsModule,
    DashboardModule,
    RestaurantsModule,
    RealtimeModule,
  ],
  // controllers: [AppController],
  // providers: [AppService],
})
export class AppModule {}
