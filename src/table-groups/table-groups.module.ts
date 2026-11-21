import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../auth/entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { TableGroupLocation } from './entities/table-group-location.entity.js';
import { TableGroup } from './entities/table-group.entity.js';
import { TableGroupsController } from './table-groups.controller.js';
import { TableGroupsService } from './table-groups.service.js';
import { FloorsModule } from '../floors/floors.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TableGroup,
      TableGroupLocation,
      User,
      Restaurant,
    ]),
    FloorsModule,
  ],
  controllers: [TableGroupsController],
  providers: [TableGroupsService],
})
export class TableGroupsModule {}
