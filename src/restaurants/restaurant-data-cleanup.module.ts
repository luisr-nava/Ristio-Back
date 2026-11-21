import { Module } from '@nestjs/common';
import { RestaurantDataCleanupService } from './restaurant-data-cleanup.service.js';

@Module({
  providers: [RestaurantDataCleanupService],
  exports: [RestaurantDataCleanupService],
})
export class RestaurantDataCleanupModule {}
