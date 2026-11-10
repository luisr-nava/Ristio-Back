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
  GetReservationAvailabilityDto,
  ListReservationsDto,
  UpdateReservationDto,
} from './dto/reservations.dto.js';
import {
  CreateReservationShiftDto,
  UpdateReservationShiftDto,
} from './dto/reservation-shifts.dto.js';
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

  @Get('shifts')
  listShifts(@Req() request: any) {
    return this.service.listShifts(request.restaurant.id);
  }

  @Post('shifts')
  createShift(@Req() request: any, @Body() dto: CreateReservationShiftDto) {
    return this.service.createShift(request.restaurant.id, dto);
  }

  @Patch('shifts/:id')
  updateShift(
    @Req() request: any,
    @Param('id') id: string,
    @Body() dto: UpdateReservationShiftDto,
  ) {
    return this.service.updateShift(request.restaurant.id, id, dto);
  }

  @Delete('shifts/:id')
  removeShift(@Req() request: any, @Param('id') id: string) {
    return this.service.removeShift(request.restaurant.id, id);
  }

  @Get('availability')
  availability(
    @Req() request: any,
    @Query() query: GetReservationAvailabilityDto,
  ) {
    return this.service.availability(request.restaurant.id, query);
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
