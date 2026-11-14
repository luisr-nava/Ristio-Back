import { Body, Controller, Headers, Post } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { GuestSessionsService } from './guest-sessions.service.js';
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';
class CreateGuestSessionDto {
  @IsString() @MinLength(1) qrToken: string;
  @IsOptional() @IsString() @MaxLength(120) customerReference?: string;
}
@Controller('guest-sessions')
export class GuestSessionsController {
  constructor(
    private readonly service: GuestSessionsService,
    private readonly realtime: RealtimeService,
  ) {}
  @Post() async create(
    @Body() dto: CreateGuestSessionDto,
    @Headers('authorization') authorization?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const result = await this.service.create(dto, authorization, idempotencyKey);
    this.realtime.emitToRestaurant(result.restaurantId, REALTIME_EVENTS.ACCOUNT_OPENED, {
      accountId: result.accountId,
      serviceLocationId: result.serviceLocationId,
      source: 'guest',
    });
    return result;
  }
}
