import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ArrayMinSize,
  ValidateNested,
} from 'class-validator';

export class UpdateBarSeatChangeDto {
  @IsDefined()
  @IsUUID('4')
  id: string;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

export class UpdateBarSeatsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  add?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpdateBarSeatChangeDto)
  changes?: UpdateBarSeatChangeDto[];
}

export class UpdateServiceLocationDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  capacity?: number;

  @IsOptional()
  @IsUUID('4')
  assignedWaiterId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  positionX?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  positionY?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  width?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  height?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([0, 90, 180, 270])
  rotation?: number;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateBarSeatsDto)
  seats?: UpdateBarSeatsDto;
}
