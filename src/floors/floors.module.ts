import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { Floor } from './entities/floor.entity.js';
import { FloorsController } from './floors.controller.js';
import { FloorsService } from './floors.service.js';
@Module({
  imports: [TypeOrmModule.forFeature([Floor]), AuthModule],
  controllers: [FloorsController],
  providers: [FloorsService],
})
export class FloorsModule {}
