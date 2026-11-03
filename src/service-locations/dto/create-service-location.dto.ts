import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ServiceLocationShape,
  ServiceLocationType,
} from '../entities/service-location.entity.js';

export class CreateServiceLocationDto {
  @IsUUID('4')
  floorId: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @IsEnum(ServiceLocationType)
  @IsIn([ServiceLocationType.TABLE])
  type: ServiceLocationType;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  capacity: number;

  @IsEnum(ServiceLocationShape)
  shape: ServiceLocationShape;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  width: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  height: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([0, 90, 180, 270])
  rotation?: number;

  @IsOptional()
  @IsUUID('4')
  assignedWaiterId?: string | null;
}
