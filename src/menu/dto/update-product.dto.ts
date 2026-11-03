import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { CreateProductDto } from './create-product.dto.js';
export class UpdateProductDto extends PartialType(
  OmitType(CreateProductDto, ['description'] as const),
) {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.trim().toLowerCase() === 'true'
        ? true
        : value.trim().toLowerCase() === 'false'
          ? false
          : value
      : value,
  )
  @IsOptional()
  @IsBoolean()
  removeImage?: boolean;
}
