import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
const trimOptional = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;
export class CreateProductDto {
  @Transform(trimOptional)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;
  @Transform(trimOptional)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) priceMinor: number;
  @IsUUID('4') categoryId: string;
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() === 'true' : value,
  )
  @IsBoolean()
  isAvailable?: boolean;
}
