import { Transform } from 'class-transformer';
import { whereAlpha2 } from 'iso-3166-1';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const trimOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmedValue = value.trim();
  return trimmedValue === '' ? undefined : trimmedValue;
};

@ValidatorConstraint({ name: 'isIsoCountryCode', async: false })
class IsIsoCountryCodeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !/^[A-Z]{2}$/.test(value)) {
      return false;
    }

    return Boolean(whereAlpha2(value));
  }

  defaultMessage(): string {
    return 'country debe ser un código ISO 3166-1 alpha-2 válido.';
  }
}

@ValidatorConstraint({ name: 'isIsoCurrencyCode', async: false })
class IsIsoCurrencyCodeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      /^[A-Z]{3}$/.test(value) &&
      Intl.supportedValuesOf('currency').includes(value)
    );
  }

  defaultMessage(): string {
    return 'currency debe ser un código ISO 4217 válido.';
  }
}

@ValidatorConstraint({ name: 'isIanaTimezone', async: false })
class IsIanaTimezoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || value.length === 0) {
      return false;
    }

    try {
      Intl.DateTimeFormat('en-US', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }

  defaultMessage(): string {
    return 'timezone debe ser una zona horaria IANA válida.';
  }
}

export class CreateRestaurantDto {
  @Transform(trimOptional)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  restaurantName: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{2}$/, {
    message: 'country debe ser un código ISO alpha-2 en mayúsculas.',
  })
  @Validate(IsIsoCountryCodeConstraint)
  country: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency debe ser un código ISO 4217 en mayúsculas.',
  })
  @Validate(IsIsoCurrencyCodeConstraint)
  currency: string;

  @Transform(trimOptional)
  @IsString()
  @Length(3, 100)
  @Validate(IsIanaTimezoneConstraint)
  timezone: string;

  @Transform(trimOptional)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @Transform(trimOptional)
  @IsOptional()
  @Matches(/^\+?[1-9]\d{1,14}$/, {
    message: 'phone debe ser un número telefónico internacional válido.',
  })
  phone?: string;

  @Transform(trimOptional)
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  businessEmail?: string;

  @Transform(trimOptional)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  taxId?: string;
}
