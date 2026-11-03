import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ServiceLocationType } from '../entities/service-location.entity.js';

export class ListServiceLocationsDto {
  @IsOptional() @IsUUID('4') floorId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsEnum(ServiceLocationType) type?: ServiceLocationType;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  isEnabled?: boolean;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  archived?: boolean;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeArchivedSeats?: boolean;
  @IsOptional() @IsUUID('4') assignedWaiterId?: string;
  @IsOptional()
  @IsIn(['name', 'createdAt', 'archivedAt', 'positionX', 'positionY'])
  sortBy?: 'name' | 'createdAt' | 'archivedAt' | 'positionX' | 'positionY';
  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
