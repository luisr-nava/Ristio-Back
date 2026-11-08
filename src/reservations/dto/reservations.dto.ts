import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ReservationStatus } from '../entities/reservation.entity.js';

const ISO_WITH_OFFSET = /(?:Z|[+-]\d{2}:\d{2})$/;

export class CreateReservationDto {
  @IsUUID('4')
  serviceLocationId: string;

  @IsString()
  @MaxLength(120)
  customerName: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  customerPhone?: string;

  @IsInt()
  @Min(1)
  partySize: number;

  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET)
  startAt: string;

  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET)
  endAt: string;

  @IsOptional()
  @IsEnum(ReservationStatus)
  status?: ReservationStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateReservationDto {
  @IsOptional()
  @IsUUID('4')
  serviceLocationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  customerPhone?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  partySize?: number;

  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET)
  startAt?: string;

  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET)
  endAt?: string;

  @IsOptional()
  @IsEnum(ReservationStatus)
  status?: ReservationStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class ListReservationsDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsEnum(ReservationStatus)
  status?: ReservationStatus;

  @IsOptional()
  @IsUUID('4')
  serviceLocationId?: string;
}
