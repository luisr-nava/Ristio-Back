import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CreateReservationDto,
  ListReservationsDto,
  UpdateReservationDto,
} from './dto/reservations.dto.js';
import { ReservationsAccessGuard } from './reservations-access.guard.js';
import { ReservationsService } from './reservations.service.js';

@Controller('reservations')
@UseGuards(ReservationsAccessGuard)
export class ReservationsController {
  constructor(private readonly service: ReservationsService) {}

  @Get()
  list(@Req() request: any, @Query() query: ListReservationsDto) {
    return this.service.list(request.restaurant.id, query);
  }

  @Get(':id')
  get(
    @Req() request: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.get(request.restaurant.id, id);
  }

  @Post()
  create(@Req() request: any, @Body() dto: CreateReservationDto) {
    return this.service.create(request.restaurant.id, dto);
  }

  @Patch(':id')
  update(
    @Req() request: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateReservationDto,
  ) {
    return this.service.update(request.restaurant.id, id, dto);
  }

  @Delete(':id')
  remove(
    @Req() request: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.remove(request.restaurant.id, id);
  }
}
