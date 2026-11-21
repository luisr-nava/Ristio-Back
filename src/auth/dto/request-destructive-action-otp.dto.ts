import { IsEnum } from 'class-validator';
import { DestructiveAction } from '../entities/destructive-action-otp.entity.js';

export { DestructiveAction };

export class RequestDestructiveActionOtpDto {
  @IsEnum(DestructiveAction)
  action: DestructiveAction;
}
