import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AccountServiceType,
  AccountStatus,
} from '../entities/account.entity.js';
import { OrderKitchenStatus } from '../entities/order.entity.js';

export class CreateAccountDto {
  @IsEnum(AccountServiceType) serviceType: AccountServiceType;
  @IsOptional() @IsString() @MaxLength(120) customerReference?: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  serviceLocationIds?: string[];
  @IsOptional() @IsUUID('4') barSeatId?: string;
  @IsOptional() @IsString() @MaxLength(254) contactName?: string;
  @IsOptional() @IsString() @MaxLength(64) contactPhone?: string;
  @IsOptional() @IsString() @MaxLength(500) deliveryAddress?: string;
}

export class UpdateAccountDto {
  @IsOptional() @IsEnum(AccountStatus) status?: AccountStatus;
}

export class CreateOrderItemDto {
  @IsUUID('4') productId: string;
  @IsInt() @Min(1) quantity: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class CreateOrderDto {
  @IsOptional() @IsUUID('4') accountId?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateAccountDto)
  account?: CreateAccountDto;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items: CreateOrderItemDto[];
}

export class UpdateOrderDto {
  @IsOptional() @IsEnum(OrderKitchenStatus) kitchenStatus?: OrderKitchenStatus;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  itemIdsToAccountId?: string[];
  @IsOptional() @IsUUID('4') targetAccountId?: string;
}

export class ListAccountsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsEnum(AccountStatus) status?: AccountStatus;
  @IsOptional() @IsEnum(AccountServiceType) serviceType?: AccountServiceType;
  @IsOptional() @IsIn(['createdAt', 'closedAt']) sortBy?:
    'createdAt' | 'closedAt';
  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}

export class ListOrdersDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsEnum(OrderKitchenStatus) kitchenStatus?: OrderKitchenStatus;
  @IsOptional() @IsIn(['createdAt', 'updatedAt']) sortBy?:
    'createdAt' | 'updatedAt';
  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
