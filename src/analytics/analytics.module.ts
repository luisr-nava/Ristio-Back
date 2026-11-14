import { Module } from '@nestjs/common';
import { AnalyticsReadService } from './analytics-read.service.js';

@Module({
  providers: [AnalyticsReadService],
  exports: [AnalyticsReadService],
})
export class AnalyticsModule {}
