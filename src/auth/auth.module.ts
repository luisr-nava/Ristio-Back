import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthService } from './auth.service.js';
import { AuthController } from './auth.controller.js';
import { envs } from '../config/envs.js';
import { AuthIdentity } from './entities/auth-identity.entity.js';
import { EmailVerificationToken } from './entities/email-verification-token.entity.js';
import { EmailModule } from '../email/email.module.js';
import { PasswordResetToken } from './entities/password-reset-token.entity.js';
import { User } from './entities/user.entity.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { OnboardingCompletedGuard } from './guards/onboarding-completed.guard.js';
import { RestaurantOwnerGuard } from './guards/restaurant-owner.guard.js';
import { JwtStrategy } from './strategies/jwt.strategies.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { Employee } from '../employees/entities/employee.entity.js';
import { RefreshTokenSession } from './entities/refresh-token-session.entity.js';
import { DestructiveActionOtp } from './entities/destructive-action-otp.entity.js';
import { CloudinaryModule } from '../restaurants/cloudinary.module.js';
import { RestaurantDataCleanupModule } from '../restaurants/restaurant-data-cleanup.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      AuthIdentity,
      EmailVerificationToken,
      PasswordResetToken,
      Restaurant,
      Employee,
      RefreshTokenSession,
      DestructiveActionOtp,
    ]),
    EmailModule,
    CloudinaryModule,
    RestaurantDataCleanupModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({
      secret: envs.jwtSecret,
      signOptions: { expiresIn: '1h' },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    JwtAuthGuard,
    OnboardingCompletedGuard,
    RestaurantOwnerGuard,
  ],
  exports: [
    AuthService,
    TypeOrmModule,
    OnboardingCompletedGuard,
    RestaurantOwnerGuard,
  ],
})
export class AuthModule {}
