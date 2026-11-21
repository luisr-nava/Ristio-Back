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
import { REALTIME_EVENTS, RealtimeService } from '../realtime/realtime.service.js';

@Controller('reservations')
@UseGuards(ReservationsAccessGuard)
export class ReservationsController {
  constructor(
    private readonly service: ReservationsService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  list(@Req() request: any, @Query() query: ListReservationsDto) {
    return this.service.list(request.restaurant.id, query);
  }

  @Get('shifts')
  listShifts(@Req() request: any) {
    return this.service.listShifts(request.restaurant.id);
  }

  @Post('shifts')
  async createShift(@Req() request: any, @Body() dto: CreateReservationShiftDto) {
    const result = await this.service.createShift(request.restaurant.id, dto);
    this.emitReservationUpdate(request.restaurant.id, { kind: 'shifts' });
    return result;
  }

  @Patch('shifts/:id')
  updateShift(
    @Req() request: any,
    @Param('id') id: string,
    @Body() dto: UpdateReservationShiftDto,
  ) {
    return this.updateShiftAndEmit(request.restaurant.id, id, dto);
  }

  @Delete('shifts/:id')
  async removeShift(@Req() request: any, @Param('id') id: string) {
    const result = await this.service.removeShift(request.restaurant.id, id);
    this.emitReservationUpdate(request.restaurant.id, { kind: 'shifts' });
    return result;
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
  async create(@Req() request: any, @Body() dto: CreateReservationDto) {
    const result = await this.service.create(request.restaurant.id, dto);
    this.emitReservationUpdate(request.restaurant.id, {
      kind: 'reservation',
      action: 'created',
      reservation: result,
    });
    return result;
  }

  @Patch(':id')
  update(
    @Req() request: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateReservationDto,
  ) {
    return this.updateReservationAndEmit(request.restaurant.id, id, dto);
  }

  @Delete(':id')
  remove(
    @Req() request: any,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.removeReservationAndEmit(request.restaurant.id, id);
  }

  private async updateShiftAndEmit(
    restaurantId: string,
    id: string,
    dto: UpdateReservationShiftDto,
  ) {
    const result = await this.service.updateShift(restaurantId, id, dto);
    this.emitReservationUpdate(restaurantId, { kind: 'shifts' });
    return result;
  }

  private async updateReservationAndEmit(
    restaurantId: string,
    id: string,
    dto: UpdateReservationDto,
  ) {
    const result = await this.service.update(restaurantId, id, dto);
    this.emitReservationUpdate(restaurantId, {
      kind: 'reservation',
      action: 'updated',
      reservation: result,
    });
    return result;
  }

  private async removeReservationAndEmit(restaurantId: string, id: string) {
    const result = await this.service.remove(restaurantId, id);
    this.emitReservationUpdate(restaurantId, {
      kind: 'reservation',
      action: 'deleted',
      reservationId: id,
      deletedAt: result.deletedAt,
    });
    return result;
  }

  private emitReservationUpdate(
    restaurantId: string,
    payload: Record<string, unknown> = {},
  ) {
    this.realtime.emitToRestaurant(
      restaurantId,
      REALTIME_EVENTS.RESERVATION_UPDATED,
      payload,
    );
  }
}
