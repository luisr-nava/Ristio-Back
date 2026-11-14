import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListProductsDto {
  @IsOptional() @IsString() @MaxLength(255) qrToken?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;

  @IsOptional() @IsIn(['active', 'archived', 'all']) status?:
    'active' | 'archived' | 'all';

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
  })
  @IsBoolean()
  availableOnly?: boolean;

  @IsOptional() @IsUUID('4') categoryId?: string;

  @IsOptional() @IsString() @MaxLength(120) search?: string;

  @IsOptional() @IsIn(['name', 'priceMinor', 'createdAt']) sortBy?:
    'name' | 'priceMinor' | 'createdAt';

  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
