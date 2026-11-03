import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module.js';
import { RestaurantsModule } from './restaurants/restaurants.module.js';
import { MenuModule } from './menu/menu.module.js';
import { EmployeesModule } from './employees/employees.module.js';
import { FloorsModule } from './floors/floors.module.js';
import { typeORMConfig } from './config/typeorm.config.js';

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
    RestaurantsModule,
  ],
  // controllers: [AppController],
  // providers: [AppService],
})
export class AppModule {}
