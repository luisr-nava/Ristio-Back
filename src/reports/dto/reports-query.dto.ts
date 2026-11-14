import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsIn,
  IsOptional,
  Max,
  Min,
  Matches,
} from 'class-validator';

export enum ReportSection {
  SALES = 'sales',
  ORDERS = 'orders',
  MENU = 'menu',
  TABLES = 'tables',
  RESERVATIONS = 'reservations',
  TEAM = 'team',
}

const SUPPORTED_REPORT_SECTIONS = [
  ReportSection.SALES,
  ReportSection.ORDERS,
  ReportSection.MENU,
  ReportSection.TABLES,
  ReportSection.TEAM,
  ReportSection.RESERVATIONS,
] as const;

export class ReportsQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  groupBy?: 'day' | 'week' | 'month';

  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeCurrent?: boolean;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? [value] : value))
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(SUPPORTED_REPORT_SECTIONS, { each: true })
  sections?: ReportSection[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
