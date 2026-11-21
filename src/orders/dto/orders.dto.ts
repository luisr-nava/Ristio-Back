import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AccountServiceType,
  AccountStatus,
  WaiterCallStatus,
} from '../entities/account.entity.js';
import { OrderKitchenStatus } from '../entities/order.entity.js';

export enum OrderAction {
  FULFILL = 'FULFILL',
}

export enum OrderFulfillmentStatus {
  PENDING = 'PENDING',
  FULFILLED = 'FULFILLED',
}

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

  @IsOptional()
  @IsEnum(WaiterCallStatus)
  waiterCallStatus?: WaiterCallStatus;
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
  @IsOptional() @IsEnum(OrderAction) action?: OrderAction;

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

  @IsOptional()
  @IsEnum(AccountServiceType)
  serviceType?: AccountServiceType;

  @IsOptional() @IsIn(['createdAt', 'closedAt']) sortBy?:
    'createdAt' | 'closedAt';

  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}

export class ListOrdersDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;

  @IsOptional()
  @IsEnum(OrderKitchenStatus)
  kitchenStatus?: OrderKitchenStatus;

  @IsOptional()
  @Transform(({ value }) =>
    value === undefined ? undefined : Array.isArray(value) ? value : [value],
  )
  @IsArray()
  @IsEnum(AccountServiceType, { each: true })
  serviceTypes?: AccountServiceType[];

  @IsOptional() @IsEnum(AccountStatus) accountStatus?: AccountStatus;

  @IsOptional()
  @IsEnum(OrderFulfillmentStatus)
  fulfillmentStatus?: OrderFulfillmentStatus;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
  })
  @IsBoolean()
  includeMetrics?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional() @IsIn(['createdAt', 'updatedAt']) sortBy?:
    'createdAt' | 'updatedAt';

  @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
