import { PartialType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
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
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export class CreateFloorDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) name: string;
  @Type(() => Number) @IsInt() @Min(400) @Max(10000) width: number;
  @Type(() => Number) @IsInt() @Min(400) @Max(10000) height: number;
}
export class UpdateFloorDto extends PartialType(CreateFloorDto) {}
export class ListFloorsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsIn(['active', 'archived', 'all']) status?: string;
  @IsOptional() @IsIn(['sortOrder', 'name', 'createdAt']) sortBy?: string;
  @IsOptional() @IsIn(['asc', 'desc']) order?: string;
}
export class FloorOrderDto {
  @IsArray() @IsUUID('4', { each: true }) floorIds: string[];
}
