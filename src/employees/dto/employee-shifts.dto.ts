import { Type } from 'class-transformer';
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
import { OPENING_HOUR_DAYS } from '../../restaurants/entities/restaurant.entity.js';

const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class EmployeeShiftPeriodDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  id?: string;

  @IsString()
  @Matches(LOCAL_TIME_PATTERN, {
    message: 'Las franjas deben usar el formato HH:mm.',
  })
  start: string;

  @IsString()
  @Matches(LOCAL_TIME_PATTERN, {
    message: 'Las franjas deben usar el formato HH:mm.',
  })
  end: string;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

export class EmployeeShiftDayDto {
  @IsIn(OPENING_HOUR_DAYS)
  day: (typeof OPENING_HOUR_DAYS)[number];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EmployeeShiftPeriodDto)
  periods: EmployeeShiftPeriodDto[];
}

export class UpdateEmployeeShiftsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EmployeeShiftDayDto)
  shifts: EmployeeShiftDayDto[];
}
