import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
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
  @IsOptional()
  @IsUUID('4')
  serviceLocationId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  serviceLocationIds?: string[];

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
  @IsIn([ReservationStatus.PENDING, ReservationStatus.CONFIRMED])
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
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  serviceLocationIds?: string[];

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
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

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

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsIn([
    'startAt',
    'endAt',
    'customerName',
    'partySize',
    'createdAt',
    'updatedAt',
  ])
  sortBy?:
    | 'startAt'
    | 'endAt'
    | 'customerName'
    | 'partySize'
    | 'createdAt'
    | 'updatedAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class GetReservationAvailabilityDto {
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET)
  startAt: string;

  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(ISO_WITH_OFFSET)
  endAt: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  partySize: number;

  @IsOptional()
  @IsUUID('4')
  floorId?: string;

  @IsOptional()
  @IsUUID('4')
  excludeReservationId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  allowCombining?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
