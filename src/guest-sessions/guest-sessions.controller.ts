import { Body, Controller, Headers, Post } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { GuestSessionsService } from './guest-sessions.service.js';
class CreateGuestSessionDto {
  @IsString() @MinLength(1) qrToken: string;
  @IsOptional() @IsString() @MaxLength(120) customerReference?: string;
}
@Controller('guest-sessions')
export class GuestSessionsController {
  constructor(private readonly service: GuestSessionsService) {}
  @Post() create(
    @Body() dto: CreateGuestSessionDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.service.create(dto, authorization);
  }
}
