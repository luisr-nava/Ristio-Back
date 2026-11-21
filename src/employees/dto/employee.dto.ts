import { PartialType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { EmployeeRole } from '../entities/employee.entity.js';
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
export class CreateEmployeeDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) firstName: string;
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(80) lastName: string;
  @Transform(trim) @IsEmail() email: string;
  @IsString() @MinLength(8) @MaxLength(128) password: string;
  @IsEnum(EmployeeRole) role: EmployeeRole;
}
export class UpdateEmployeeDto extends PartialType(CreateEmployeeDto) {}
export class EmployeeStatusDto {
  @IsBoolean() isActive: boolean;
}
export class EmployeePasswordDto {
  @IsString() @MinLength(8) @MaxLength(128) password: string;
}
export class EmployeeLoginDto {
  @IsUUID('4') employeeLoginUuid: string;
  @Transform(trim) @IsEmail() email: string;
  @IsString() @MinLength(8) @MaxLength(128) password: string;
}
export class ListEmployeesDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @MaxLength(254) search?: string;
  @IsOptional() @IsEnum(EmployeeRole) role?: EmployeeRole;
  @IsOptional() status?: 'active' | 'inactive' | 'archived' | 'all';
  @IsOptional() sortBy?: 'firstName' | 'lastName' | 'createdAt';
  @IsOptional() order?: 'asc' | 'desc';
}
