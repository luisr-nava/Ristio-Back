import { Equals, IsString, Matches } from 'class-validator';

export const RESET_RESTAURANT_DATA_CONFIRMATION = 'RESET RESTAURANT DATA';

export class ResetRestaurantDataDto {
  @IsString()
  @Equals(RESET_RESTAURANT_DATA_CONFIRMATION)
  confirmation: string;

  @IsString()
  @Matches(/^\d{6}$/)
  otp: string;
}
