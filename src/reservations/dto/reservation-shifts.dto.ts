import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { OPENING_HOUR_DAYS } from '../../restaurants/entities/restaurant.entity.js';

const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const booleanValue = ({ value }: { value: unknown }) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};

export class CreateReservationShiftDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsIn(OPENING_HOUR_DAYS)
  day: (typeof OPENING_HOUR_DAYS)[number];

  @Matches(LOCAL_TIME)
  start: string;

  @Matches(LOCAL_TIME)
  end: string;

  @Transform(booleanValue)
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class UpdateReservationShiftDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsIn(OPENING_HOUR_DAYS)
  day?: (typeof OPENING_HOUR_DAYS)[number];

  @IsOptional()
  @Matches(LOCAL_TIME)
  start?: string;

  @IsOptional()
  @Matches(LOCAL_TIME)
  end?: string;

  @Transform(booleanValue)
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}
