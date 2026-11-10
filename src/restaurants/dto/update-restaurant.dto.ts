import { PartialType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CreateRestaurantDto } from './create-restaurant.dto.js';
import { OPENING_HOUR_DAYS } from '../entities/restaurant.entity.js';

export class OpeningHoursPeriodDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  start: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  end: string;

  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class OpeningHoursDayDto {
  @IsIn(OPENING_HOUR_DAYS)
  day: (typeof OPENING_HOUR_DAYS)[number];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursPeriodDto)
  periods: OpeningHoursPeriodDto[];
}

export class UpdateRestaurantDto extends PartialType(CreateRestaurantDto) {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OpeningHoursDayDto)
  openingHours?: OpeningHoursDayDto[];

  @Transform(({ value }: { value: unknown }) => {
    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'string') {
      const normalizedValue = value.trim().toLowerCase();
      if (normalizedValue === 'true') {
        return true;
      }
      if (normalizedValue === 'false') {
        return false;
      }
    }

    return value;
  })
  @IsOptional()
  @IsBoolean()
  removeImage?: boolean;
}
