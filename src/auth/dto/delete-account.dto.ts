import {
  Equals,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export const DELETE_ACCOUNT_CONFIRMATION = 'DELETE MY ACCOUNT';

export class DeleteAccountDto {
  @IsString()
  @Equals(DELETE_ACCOUNT_CONFIRMATION)
  confirmation: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword?: string;

  @IsString()
  @Matches(/^\d{6}$/)
  otp: string;
}
