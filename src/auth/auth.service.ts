import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { CreateAuthDto } from './dto/create-auth.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { UpdateAuthDto } from './dto/update-auth.dto.js';
import { UpdateAuthenticatedProfileDto } from './dto/update-authenticated-profile.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import {
  DELETE_ACCOUNT_CONFIRMATION,
  DeleteAccountDto,
} from './dto/delete-account.dto.js';
import {
  DestructiveAction,
  DestructiveActionOtp,
} from './entities/destructive-action-otp.entity.js';
import { InjectRepository } from '@nestjs/typeorm';
import { OAuth2Client } from 'google-auth-library';
import { envs } from '../config/envs.js';
import { AuthIdentity } from './entities/auth-identity.entity.js';
import { EmailVerificationToken } from './entities/email-verification-token.entity.js';
import { PasswordResetToken } from './entities/password-reset-token.entity.js';
import { User } from './entities/user.entity.js';
import { Restaurant } from '../restaurants/entities/restaurant.entity.js';
import { EmailService } from '../email/email.service.js';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import {
  DataSource,
  DeepPartial,
  EntityManager,
  MoreThan,
  Repository,
} from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Employee } from '../employees/entities/employee.entity.js';
import {
  RefreshTokenSession,
  RefreshTokenSubjectType,
} from './entities/refresh-token-session.entity.js';
import { CloudinaryService } from '../restaurants/cloudinary.service.js';
import { RestaurantDataCleanupService } from '../restaurants/restaurant-data-cleanup.service.js';

const GOOGLE_PROVIDER = 'google';
const GOOGLE_ISSUERS = new Set([
  'accounts.google.com',
  'https://accounts.google.com',
]);
const VERIFICATION_CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_RESENDS_PER_HOUR = 5;
const MAX_VERIFICATION_ATTEMPTS_PER_CODE = 5;
const MAX_VERIFICATION_ATTEMPTS_PER_HOUR = 10;
const MAX_CODE_GENERATION_ATTEMPTS = 10;
const EMAIL_VERIFICATION_REQUIRED = 'EMAIL_VERIFICATION_REQUIRED';
const PASSWORD_RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
const PASSWORD_RESET_COOLDOWN_MS = 60 * 1000;
const MAX_PASSWORD_RESET_REQUESTS_PER_HOUR = 5;
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ACCESS_TOKEN_TTL = '1h';
const DESTRUCTIVE_OTP_TTL_MS = 60 * 60 * 1000;
const DESTRUCTIVE_OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const DESTRUCTIVE_OTP_MAX_REQUESTS_PER_HOUR = 5;
const DESTRUCTIVE_OTP_MAX_FAILED_ATTEMPTS = 5;

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private readonly authRepository: Repository<User>,
    @InjectRepository(AuthIdentity)
    private readonly authIdentityRepository: Repository<AuthIdentity>,
    @InjectRepository(EmailVerificationToken)
    private readonly verificationTokenRepository: Repository<EmailVerificationToken>,
    @InjectRepository(PasswordResetToken)
    private readonly passwordResetTokenRepository: Repository<PasswordResetToken>,
    @InjectRepository(Restaurant)
    private readonly restaurantRepository: Repository<Restaurant>,
    @InjectRepository(RefreshTokenSession)
    private readonly refreshTokenSessionRepository: Repository<RefreshTokenSession>,
    private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly restaurantDataCleanup: RestaurantDataCleanupService,
  ) {}

  private readonly googleClient = new OAuth2Client(envs.googleClientId);
  private readonly logger = new Logger(AuthService.name);

  async create(createUserDto: CreateUserDto) {
    const { password, ...user } = createUserDto;
    const email = this.normalizeEmail(user.email);
    const existingUser = await this.findUserByEmail(email);
    if (existingUser) {
      await this.throwRegistrationConflict(existingUser);
    }

    const createUserPayload: DeepPartial<User> = {
      ...user,
      email,
      password: bcrypt.hashSync(password, 10),
      isVerify: false,
    };

    const newUser = this.authRepository.create(createUserPayload);
    let savedUser: User;
    try {
      savedUser = await this.authRepository.save(newUser);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        const conflictingUser = await this.findUserByEmail(email);
        if (conflictingUser) {
          await this.throwRegistrationConflict(conflictingUser);
        }
        throw new ConflictException(`El email ${email} ya está registrado.`);
      }
      throw error;
    }

    return this.buildAuthenticationResponse(savedUser);
  }

  async authenticateWithGoogle(idToken: string) {
    const googleUser = await this.verifyGoogleIdToken(idToken);

    const existingIdentity = await this.findGoogleIdentity(googleUser.sub);
    const googleAccount = existingIdentity
      ? { user: this.getIdentityUser(existingIdentity), created: false }
      : await this.createGoogleUser(googleUser);
    const { user } = googleAccount;

    if (!user.isActive) {
      throw new UnauthorizedException('Usuario desactivado');
    }

    return this.createOwnerLoginSession(user);
  }

  async login(email: string, password: string) {
    const user = await this.findUserByEmail(this.normalizeEmail(email));
    if (!user) {
      this.throwInvalidCredentials();
    }

    const storedPassword = user.password;
    if (!storedPassword) {
      const googleIdentity = await this.authIdentityRepository.findOne({
        where: { userId: user.id, provider: GOOGLE_PROVIDER },
      });
      if (googleIdentity) {
        throw new ConflictException({
          code: 'AUTH_METHOD_CONFLICT',
          message: 'Esta cuenta utiliza Google. Iniciá sesión con Google.',
        });
      }

      this.throwInvalidCredentials();
    }

    const passwordMatches = await bcrypt.compare(password, storedPassword);
    if (!passwordMatches) {
      this.throwInvalidCredentials();
    }

    if (!user.isActive) {
      throw new ForbiddenException({
        code: 'USER_INACTIVE',
        message: 'Esta cuenta se encuentra desactivada.',
      });
    }

    return this.createOwnerLoginSession(user);
  }

  async forgotPassword(email: string) {
    const user = await this.findUserByEmail(this.normalizeEmail(email));

    if (user && user.isActive && !user.password) {
      const googleIdentity = await this.authIdentityRepository.findOne({
        where: { userId: user.id, provider: GOOGLE_PROVIDER },
      });
      if (googleIdentity) {
        throw new ConflictException({
          code: 'AUTH_METHOD_CONFLICT',
          message:
            'Este correo está registrado con Google. Iniciá sesión utilizando Google.',
        });
      }
    }

    if (user && user.isActive && user.password) {
      try {
        const tokenSent = await this.sendPasswordResetEmail(user);
        if (!tokenSent) {
          this.logger.debug(
            'Password reset request omitted because the account state or request limits do not allow a new link.',
          );
        }
      } catch {
        this.logger.warn('Password reset request failed before activation.');
      }
    }

    return {
      message:
        'Si existe una cuenta asociada a este correo, recibirás un enlace para restablecer tu contraseña.',
    };
  }

  async resetPassword(token: string, newPassword: string) {
    const tokenHash = this.hashPasswordResetToken(token);
    const passwordHash = await bcrypt.hash(newPassword, 10);
    const updatedUser = await this.dataSource.transaction(async (manager) => {
      const tokenRepository = manager.getRepository(PasswordResetToken);
      const userRepository = manager.getRepository(User);
      const resetToken = await tokenRepository.findOne({
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });

      if (
        !resetToken ||
        !resetToken.activatedAt ||
        resetToken.usedAt ||
        resetToken.invalidatedAt ||
        resetToken.expiresAt <= new Date()
      ) {
        return null;
      }

      const user = await userRepository.findOne({
        where: { id: resetToken.userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user || !user.isActive || !user.password) {
        return null;
      }

      const now = new Date();
      await userRepository.update(user.id, { password: passwordHash });
      await tokenRepository.update(resetToken.id, { usedAt: now });
      await tokenRepository
        .createQueryBuilder()
        .update(PasswordResetToken)
        .set({ invalidatedAt: now })
        .where('"userId" = :userId', { userId: user.id })
        .andWhere('"id" != :tokenId', { tokenId: resetToken.id })
        .andWhere('"usedAt" IS NULL')
        .andWhere('"invalidatedAt" IS NULL')
        .execute();

      return user;
    });

    if (!updatedUser) {
      throw new BadRequestException(
        'El enlace de recuperación es inválido o vencido.',
      );
    }

    try {
      await this.emailService.sendPasswordChangedEmail({
        toEmail: updatedUser.email,
        toName: updatedUser.fullName,
      });
    } catch {
      this.logger.warn('Password reset confirmation email could not be sent.');
    }

    return {
      message: 'Contraseña actualizada correctamente. Ya podés iniciar sesión.',
    };
  }

  findAll() {
    return `This action returns all auth`;
  }

  findOne(id: number) {
    return `This action returns a #${id} auth`;
  }

  update(id: number, updateAuthDto: UpdateAuthDto) {
    return `This action updates a #${id} auth`;
  }

  remove(id: number) {
    return `This action removes a #${id} auth`;
  }

  async verifyEmail(email: string, code: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const result = await this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const tokenRepository = manager.getRepository(EmailVerificationToken);
      const user = await userRepository
        .createQueryBuilder('user')
        .setLock('pessimistic_write')
        .where('LOWER("user"."email") = :email', {
          email: normalizedEmail,
        })
        .getOne();

      if (!user || !user.isActive || user.isVerify) {
        return false;
      }

      const now = new Date();
      const verificationCode = await tokenRepository
        .createQueryBuilder('verificationCode')
        .setLock('pessimistic_write')
        .where('"verificationCode"."userId" = :userId', { userId: user.id })
        .andWhere('"verificationCode"."activatedAt" IS NOT NULL')
        .andWhere('"verificationCode"."usedAt" IS NULL')
        .andWhere('"verificationCode"."invalidatedAt" IS NULL')
        .orderBy('"verificationCode"."createdAt"', 'DESC')
        .getOne();

      if (!verificationCode) {
        return false;
      }

      if (verificationCode.expiresAt <= now) {
        await tokenRepository.update(verificationCode.id, {
          invalidatedAt: now,
        });
        return false;
      }

      const codeHash = this.hashVerificationCode(user.id, code);
      if (!this.matchesVerificationCode(verificationCode.codeHash, codeHash)) {
        const attemptsInWindow = await this.countRecentVerificationAttempts(
          tokenRepository,
          user.id,
          now,
        );
        const attemptCount = verificationCode.attemptCount + 1;
        const reachedAttemptLimit =
          attemptCount >= MAX_VERIFICATION_ATTEMPTS_PER_CODE ||
          attemptsInWindow + 1 >= MAX_VERIFICATION_ATTEMPTS_PER_HOUR;

        await tokenRepository.update(verificationCode.id, {
          attemptCount,
          invalidatedAt: reachedAttemptLimit ? now : undefined,
        });
        return false;
      }

      await userRepository.update(user.id, { isVerify: true });
      await tokenRepository.update(verificationCode.id, { usedAt: now });
      await tokenRepository
        .createQueryBuilder()
        .update(EmailVerificationToken)
        .set({ invalidatedAt: now })
        .where('"userId" = :userId', { userId: user.id })
        .andWhere('"id" != :codeId', { codeId: verificationCode.id })
        .andWhere('"usedAt" IS NULL')
        .andWhere('"invalidatedAt" IS NULL')
        .execute();

      return true;
    });

    if (!result) {
      throw new BadRequestException(
        'Código de verificación inválido o vencido.',
      );
    }

    return { message: 'Correo electrónico verificado correctamente.' };
  }

  async resendVerification(email: string) {
    const user = await this.findUserByEmail(this.normalizeEmail(email));
    const restaurant = user
      ? await this.restaurantRepository.findOne({ where: { ownerId: user.id } })
      : null;

    if (user && restaurant && user.isActive && !user.isVerify) {
      try {
        const codeSent = await this.sendVerificationCodeEmail(user, true);
        if (!codeSent) {
          this.logger.debug(
            'OTP resend omitted because the account state or resend limits do not allow a new code.',
          );
        }
      } catch {
        this.logger.warn('OTP resend failed before activation.');
      }
    }

    return {
      message:
        'Si la cuenta requiere verificación, recibirás un nuevo código en tu correo.',
    };
  }

  private async findUserByEmail(email: string): Promise<User | null> {
    return this.authRepository
      .createQueryBuilder('user')
      .where('LOWER("user"."email") = :email', { email })
      .getOne();
  }

  async getAuthenticatedSession(user: User) {
    const restaurant = await this.restaurantRepository.findOne({
      where: { ownerId: user.id },
    });
    const onboarding = this.buildOnboardingState(user, restaurant);

    return {
      user: this.toUserResponse(user),
      restaurant: restaurant ? this.toRestaurantResponse(restaurant) : null,
      onboarding,
      canAccessFull: onboarding.completed,
    };
  }

  async requestDestructiveActionOtp(
    ownerId: string,
    action: DestructiveAction,
  ) {
    const now = new Date();
    const pending = await this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const user = await userRepository.findOne({
        where: { id: ownerId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user || !user.isActive) {
        throw new UnauthorizedException({
          code: 'USER_UNAUTHORIZED',
          message: 'No se pudo validar tu sesión.',
        });
      }

      if (!user.isVerify) {
        throw new ForbiddenException({
          code: EMAIL_VERIFICATION_REQUIRED,
          message: 'Debés verificar tu correo electrónico para continuar.',
        });
      }

      if (
        action === DestructiveAction.RESET_RESTAURANT_DATA &&
        !(await manager.getRepository(Restaurant).findOneBy({
          ownerId,
        }))
      ) {
        throw new ForbiddenException({
          code: 'RESTAURANT_NOT_FOUND',
          message: 'No hay un restaurante activo para limpiar.',
        });
      }

      const otpRepository = manager.getRepository(DestructiveActionOtp);
      const latest = await otpRepository.findOne({
        where: { ownerId, action },
        order: { generatedAt: 'DESC' },
      });

      if (
        latest &&
        now.getTime() - latest.generatedAt.getTime() <
          DESTRUCTIVE_OTP_RESEND_COOLDOWN_MS
      ) {
        throw new HttpException(
          {
          code: 'DESTRUCTIVE_OTP_RATE_LIMITED',
          message: 'Esperá un minuto antes de solicitar otro código.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      const requestedAfter = new Date(
        now.getTime() - 60 * 60 * 1000,
      );
      const requestsInLastHour = await otpRepository
        .createQueryBuilder('otp')
        .where('otp.ownerId = :ownerId', { ownerId })
        .andWhere('otp.action = :action', { action })
        .andWhere('otp.generatedAt >= :requestedAfter', { requestedAfter })
        .getCount();

      if (requestsInLastHour >= DESTRUCTIVE_OTP_MAX_REQUESTS_PER_HOUR) {
        throw new HttpException(
          {
          code: 'DESTRUCTIVE_OTP_RATE_LIMITED',
          message: 'Alcanzaste el límite de solicitudes. Intentá más tarde.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
      const otp = otpRepository.create({
        ownerId,
        action,
        codeHash: this.hashDestructiveActionOtp(ownerId, action, code),
        generatedAt: now,
        expiresAt: new Date(now.getTime() + DESTRUCTIVE_OTP_TTL_MS),
        deliveredAt: null,
        deliveryFailedAt: null,
        invalidatedAt: null,
        usedAt: null,
        blockedAt: null,
        failedAttempts: 0,
      });

      await otpRepository.save(otp);

      return {
        id: otp.id,
        code,
        email: user.email,
        name: user.fullName,
      };
    });

    try {
      await this.emailService.sendDestructiveActionOtpEmail({
        toEmail: pending.email,
        toName: pending.name,
        action,
        code: pending.code,
      });
    } catch {
      await this.dataSource.transaction(async (manager) => {
        await manager.getRepository(DestructiveActionOtp).update(
          { id: pending.id, ownerId, action },
          { deliveryFailedAt: new Date() },
        );
      });

      throw new ServiceUnavailableException({
        code: 'DESTRUCTIVE_OTP_DELIVERY_FAILED',
        message: 'No se pudo enviar el código. Intentá nuevamente.',
      });
    }

    await this.dataSource.transaction(async (manager) => {
      const otpRepository = manager.getRepository(DestructiveActionOtp);
      const otp = await otpRepository.findOne({
        where: { id: pending.id, ownerId, action },
        lock: { mode: 'pessimistic_write' },
      });

      if (!otp || otp.deliveryFailedAt) {
        throw new ServiceUnavailableException({
          code: 'DESTRUCTIVE_OTP_DELIVERY_FAILED',
          message: 'No se pudo activar el código. Intentá nuevamente.',
        });
      }

      await otpRepository
        .createQueryBuilder()
        .update(DestructiveActionOtp)
        .set({ invalidatedAt: now })
        .where('ownerId = :ownerId', { ownerId })
        .andWhere('action = :action', { action })
        .andWhere('id <> :id', { id: pending.id })
        .andWhere('invalidatedAt IS NULL')
        .andWhere('usedAt IS NULL')
        .execute();

      otp.deliveredAt = new Date();
      await otpRepository.save(otp);
    });

    return {
      message: 'Te enviamos un código de verificación.',
      expiresIn: DESTRUCTIVE_OTP_TTL_MS / 1000,
    };
  }

  async verifyDestructiveActionOtp(
    ownerId: string,
    action: DestructiveAction,
    code: string,
  ): Promise<string> {
    if (!/^\d{6}$/.test(code)) {
      throw new BadRequestException({
        code: 'DESTRUCTIVE_OTP_INVALID',
        message: 'El código de verificación no es válido.',
      });
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const otpRepository = manager.getRepository(DestructiveActionOtp);
      const otp = await otpRepository
        .createQueryBuilder('otp')
        .where('otp.ownerId = :ownerId', { ownerId })
        .andWhere('otp.action = :action', { action })
        .andWhere('otp.deliveredAt IS NOT NULL')
        .andWhere('otp.invalidatedAt IS NULL')
        .andWhere('otp.usedAt IS NULL')
        .orderBy('otp.generatedAt', 'DESC')
        .setLock('pessimistic_write')
        .getOne();

      if (!otp) return { kind: 'invalid' as const };
      if (otp.blockedAt) return { kind: 'blocked' as const };
      if (otp.usedAt) return { kind: 'used' as const };
      if (otp.invalidatedAt || !otp.deliveredAt) {
        return { kind: 'invalid' as const };
      }
      if (otp.expiresAt <= new Date()) {
        return { kind: 'expired' as const };
      }

      const expectedHash = this.hashDestructiveActionOtp(
        ownerId,
        action,
        code,
      );
      const expectedBuffer = Buffer.from(expectedHash, 'hex');
      const storedBuffer = Buffer.from(otp.codeHash, 'hex');
      const matches =
        expectedBuffer.length === storedBuffer.length &&
        timingSafeEqual(expectedBuffer, storedBuffer);

      if (!matches) {
        otp.failedAttempts += 1;
        if (otp.failedAttempts >= DESTRUCTIVE_OTP_MAX_FAILED_ATTEMPTS) {
          otp.blockedAt = new Date();
        }
        await otpRepository.save(otp);

        return otp.blockedAt
          ? { kind: 'blocked' as const }
          : { kind: 'invalid' as const };
      }

      return { kind: 'valid' as const, otpId: otp.id };
    });

    if (result.kind === 'valid') return result.otpId;
    if (result.kind === 'blocked') {
      throw new HttpException(
        {
        code: 'DESTRUCTIVE_OTP_BLOCKED',
        message: 'El código quedó bloqueado por demasiados intentos.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (result.kind === 'expired') {
      throw new BadRequestException({
        code: 'DESTRUCTIVE_OTP_EXPIRED',
        message: 'El código de verificación venció.',
      });
    }
    if (result.kind === 'used') {
      throw new BadRequestException({
        code: 'DESTRUCTIVE_OTP_USED',
        message: 'El código de verificación ya fue utilizado.',
      });
    }

    throw new BadRequestException({
      code: 'DESTRUCTIVE_OTP_INVALID',
      message: 'El código de verificación es incorrecto.',
    });
  }

  async consumeDestructiveActionOtp(
    manager: EntityManager,
    ownerId: string,
    action: DestructiveAction,
    otpId: string,
    code: string,
  ) {
    const otpRepository = manager.getRepository(DestructiveActionOtp);
    const otp = await otpRepository.findOne({
      where: { id: otpId, ownerId, action },
      lock: { mode: 'pessimistic_write' },
    });

    if (
      !otp ||
      otp.invalidatedAt ||
      otp.usedAt ||
      otp.blockedAt ||
      !otp.deliveredAt ||
      otp.expiresAt <= new Date()
    ) {
      throw new BadRequestException({
        code: 'DESTRUCTIVE_OTP_INVALID',
        message: 'El código de verificación ya no es válido.',
      });
    }

    const expectedHash = this.hashDestructiveActionOtp(ownerId, action, code);
    const expectedBuffer = Buffer.from(expectedHash, 'hex');
    const storedBuffer = Buffer.from(otp.codeHash, 'hex');
    if (
      expectedBuffer.length !== storedBuffer.length ||
      !timingSafeEqual(expectedBuffer, storedBuffer)
    ) {
      throw new BadRequestException({
        code: 'DESTRUCTIVE_OTP_INVALID',
        message: 'El código de verificación ya no es válido.',
      });
    }

    otp.usedAt = new Date();
    await otpRepository.save(otp);
  }

  async updateAuthenticatedProfile(
    userId: string,
    dto: UpdateAuthenticatedProfileDto,
  ) {
    const user = await this.authRepository.findOne({
      where: { id: userId },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Usuario no autorizado.');
    }

    if (dto.fullName !== undefined) {
      user.fullName = dto.fullName;
    }
    if (dto.profileImage !== undefined) {
      user.profileImage = dto.profileImage || undefined;
    }

    const updatedUser = await this.authRepository.save(user);
    return { user: this.toUserResponse(updatedUser) };
  }

  async deleteAuthenticatedAccount(userId: string, dto: DeleteAccountDto) {
    if (dto.confirmation !== DELETE_ACCOUNT_CONFIRMATION) {
      throw new BadRequestException({
        code: 'ACCOUNT_DELETION_CONFIRMATION_REQUIRED',
        message: 'La confirmación para eliminar la cuenta no es válida.',
      });
    }

    const otpId = await this.verifyDestructiveActionOtp(
      userId,
      DestructiveAction.DELETE_ACCOUNT,
      dto.otp,
    );

    const result = await this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const identityRepository = manager.getRepository(AuthIdentity);
      const user = await userRepository.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user || !user.isActive) {
        throw new UnauthorizedException({
          code: 'ACCOUNT_DELETION_REAUTH_FAILED',
          message: 'No se pudo volver a verificar tu identidad.',
        });
      }

      if (user.password) {
        if (!dto.currentPassword) {
          throw new ConflictException({
            code: 'AUTH_METHOD_CONFLICT',
            message:
              'Esta cuenta requiere la contraseña actual para eliminarse.',
          });
        }

        if (!(await bcrypt.compare(dto.currentPassword, user.password))) {
          throw new UnauthorizedException({
            code: 'ACCOUNT_DELETION_REAUTH_FAILED',
            message: 'No se pudo volver a verificar tu identidad.',
          });
        }
      }

      await this.consumeDestructiveActionOtp(
        manager,
        userId,
        DestructiveAction.DELETE_ACCOUNT,
        otpId,
        dto.otp,
      );

      const restaurant = await manager.getRepository(Restaurant).findOne({
        where: { ownerId: user.id },
        lock: { mode: 'pessimistic_write' },
      });
      const restaurantCleanup = restaurant
        ? await this.restaurantDataCleanup.deleteRestaurantData(
            manager,
            restaurant.id,
          )
        : { imagePublicIds: [] };

      await manager.getRepository(RefreshTokenSession).delete({
        ownerId: user.id,
      });
      await manager.getRepository(EmailVerificationToken).delete({
        userId: user.id,
      });
      await manager.getRepository(PasswordResetToken).delete({
        userId: user.id,
      });
      await identityRepository.delete({ userId: user.id });

      if (restaurant) {
        await manager.getRepository(Restaurant).delete({ id: restaurant.id });
      }
      await userRepository.delete({ id: user.id });

      return {
        restaurantId: restaurant?.id ?? null,
        imagePublicIds: [
          ...(restaurant?.imagePublicId ? [restaurant.imagePublicId] : []),
          ...restaurantCleanup.imagePublicIds,
        ],
      };
    });

    if (result.restaurantId && result.imagePublicIds.length) {
      await this.removeDeletedRestaurantImages(
        result.restaurantId,
        result.imagePublicIds,
      );
    }

    return { restaurantId: result.restaurantId };
  }

  async changeAuthenticatedPassword(userId: string, dto: ChangePasswordDto) {
    await this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const identityRepository = manager.getRepository(AuthIdentity);
      const user = await userRepository.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user || !user.isActive) {
        throw new UnauthorizedException('Usuario no autorizado.');
      }

      if (!user.password) {
        const googleIdentity = await identityRepository.findOneBy({
          userId: user.id,
          provider: GOOGLE_PROVIDER,
        });
        if (googleIdentity) {
          throw new ConflictException({
            code: 'AUTH_METHOD_CONFLICT',
            message:
              'Esta cuenta utiliza Google y no tiene una contraseña local.',
          });
        }
        this.throwInvalidCredentials();
      }

      const currentPasswordMatches = await bcrypt.compare(
        dto.currentPassword,
        user.password,
      );
      if (!currentPasswordMatches) {
        this.throwInvalidCredentials();
      }

      const newPasswordMatchesCurrent = await bcrypt.compare(
        dto.newPassword,
        user.password,
      );
      if (newPasswordMatchesCurrent) {
        throw new BadRequestException({
          code: 'PASSWORD_UNCHANGED',
          message: 'La nueva contraseña debe ser diferente de la actual.',
        });
      }

      user.password = await bcrypt.hash(dto.newPassword, 10);
      await userRepository.save(user);
      await this.revokeOwnerRefreshSessions(manager, user.id, new Date());
    });

    return {
      message: 'Contraseña actualizada. Iniciá sesión nuevamente.',
    };
  }

  async getOnboardingState(userId: string) {
    const user = await this.authRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado');
    }

    const restaurant = await this.restaurantRepository.findOne({
      where: { ownerId: user.id },
    });
    return this.buildOnboardingState(user, restaurant);
  }

  async sendOnboardingVerificationCode(userId: string): Promise<void> {
    const user = await this.authRepository.findOne({ where: { id: userId } });
    if (!user || !user.isActive || user.isVerify) {
      return;
    }

    const restaurant = await this.restaurantRepository.findOne({
      where: { ownerId: user.id },
    });
    if (!restaurant) {
      return;
    }

    try {
      const codeSent = await this.sendVerificationCodeEmail(user, false);
      if (!codeSent) {
        this.logger.debug(
          'Onboarding OTP was not activated after restaurant creation.',
        );
      }
    } catch {
      this.logger.warn(
        'Onboarding OTP could not be sent after restaurant creation.',
      );
    }
  }

  private async buildAuthenticationResponse(user: User) {
    const session = await this.getAuthenticatedSession(user);
    const accessToken = await this.jwtService.signAsync(
      { sub: user.id },
      { expiresIn: ACCESS_TOKEN_TTL },
    );

    return {
      accessToken,
      tokenType: 'Bearer',
      ...session,
    };
  }

  async createOwnerLoginSession(user: User) {
    const response = await this.buildAuthenticationResponse(user);
    const restaurant = await this.restaurantRepository.findOneBy({
      ownerId: user.id,
    });
    const refreshSession = await this.createRefreshTokenSession({
      subjectType: RefreshTokenSubjectType.OWNER,
      ownerId: user.id,
      employeeId: null,
      restaurantId: restaurant?.id ?? null,
      employeeTokenVersion: null,
    });

    return { response, refreshToken: refreshSession.refreshToken };
  }

  async createStaffLoginSession(employee: Employee, restaurant: Restaurant) {
    const accessToken = await this.createStaffAccessToken(employee);
    const refreshSession = await this.createRefreshTokenSession({
      subjectType: RefreshTokenSubjectType.STAFF,
      ownerId: null,
      employeeId: employee.id,
      restaurantId: restaurant.id,
      employeeTokenVersion: employee.tokenVersion,
    });

    return {
      refreshToken: refreshSession.refreshToken,
      response: {
        accessToken,
        tokenType: 'Bearer',
        employee: {
          id: employee.id,
          firstName: employee.firstName,
          lastName: employee.lastName,
          email: employee.email,
          role: employee.role,
          isActive: employee.isActive,
          createdAt: employee.createdAt,
          updatedAt: employee.updatedAt,
        },
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          currencyCode: restaurant.currencyCode,
          timezone: restaurant.timezone,
        },
      },
    };
  }

  async refresh(refreshToken: string) {
    const refreshedSession = await this.dataSource.transaction(
      async (manager) => {
        const now = new Date();
        const sessionRepository = manager.getRepository(RefreshTokenSession);
        const session = await sessionRepository.findOne({
          where: { tokenHash: this.hashRefreshToken(refreshToken) },
          lock: { mode: 'pessimistic_write' },
        });

        if (!session) {
          return null;
        }

        if (session.revokedAt) {
          await this.revokeActiveRefreshSessions(manager, session, now);
          return null;
        }

        if (session.expiresAt <= now) {
          session.revokedAt = now;
          await sessionRepository.save(session);
          await this.revokeActiveRefreshSessions(manager, session, now);
          return null;
        }

        let accessToken: string;
        let replacement: Pick<
          RefreshTokenSession,
          | 'subjectType'
          | 'ownerId'
          | 'employeeId'
          | 'restaurantId'
          | 'employeeTokenVersion'
        >;

        if (session.subjectType === RefreshTokenSubjectType.OWNER) {
          if (!session.ownerId) {
            session.revokedAt = now;
            await sessionRepository.save(session);
            return null;
          }
          const owner = await manager.getRepository(User).findOneBy({
            id: session.ownerId,
          });
          if (!owner?.isActive) {
            await this.revokeActiveRefreshSessions(manager, session, now);
            return null;
          }

          const restaurant = await manager.getRepository(Restaurant).findOneBy({
            ownerId: owner.id,
          });
          if (
            session.restaurantId &&
            (!restaurant || restaurant.id !== session.restaurantId)
          ) {
            await this.revokeActiveRefreshSessions(manager, session, now);
            return null;
          }

          accessToken = await this.jwtService.signAsync(
            { sub: owner.id },
            { expiresIn: ACCESS_TOKEN_TTL },
          );
          replacement = {
            subjectType: RefreshTokenSubjectType.OWNER,
            ownerId: owner.id,
            employeeId: null,
            restaurantId: restaurant?.id ?? null,
            employeeTokenVersion: null,
          };
        } else if (session.subjectType === RefreshTokenSubjectType.STAFF) {
          if (!session.employeeId || !session.restaurantId) {
            session.revokedAt = now;
            await sessionRepository.save(session);
            return null;
          }
          const employee = await manager.getRepository(Employee).findOne({
            where: {
              id: session.employeeId,
              restaurantId: session.restaurantId,
            },
            lock: { mode: 'pessimistic_read' },
          });
          const restaurant = await manager.getRepository(Restaurant).findOneBy({
            id: session.restaurantId,
          });
          if (
            !employee ||
            !restaurant ||
            employee.deletedAt ||
            !employee.isActive ||
            employee.tokenVersion !== session.employeeTokenVersion
          ) {
            await this.revokeActiveRefreshSessions(manager, session, now);
            return null;
          }

          accessToken = await this.createStaffAccessToken(employee);
          replacement = {
            subjectType: RefreshTokenSubjectType.STAFF,
            ownerId: null,
            employeeId: employee.id,
            restaurantId: restaurant.id,
            employeeTokenVersion: employee.tokenVersion,
          };
        } else {
          session.revokedAt = now;
          await sessionRepository.save(session);
          return null;
        }

        const next = await this.createRefreshTokenSession(replacement, manager);
        session.revokedAt = now;
        session.replacedBySessionId = next.sessionId;
        await sessionRepository.save(session);

        return {
          accessToken,
          tokenType: 'Bearer',
          refreshToken: next.refreshToken,
        };
      },
    );

    if (!refreshedSession) this.throwInvalidRefreshSession();
    return refreshedSession;
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    await this.dataSource.transaction(async (manager) => {
      const session = await manager.getRepository(RefreshTokenSession).findOne({
        where: { tokenHash: this.hashRefreshToken(refreshToken) },
        lock: { mode: 'pessimistic_write' },
      });
      if (session && !session.revokedAt) {
        session.revokedAt = new Date();
        await manager.getRepository(RefreshTokenSession).save(session);
      }
    });
  }

  setRefreshCookie(response: Response, refreshToken: string) {
    response.cookie(
      'ristio_refresh_token',
      refreshToken,
      this.refreshCookieOptions(),
    );
  }

  clearRefreshCookie(response: Response) {
    response.clearCookie(
      'ristio_refresh_token',
      this.refreshCookieOptions(false),
    );
  }

  assertTrustedRefreshOrigin(request: Request) {
    const origin = request.headers.origin;
    if (origin && origin !== envs.frontendUrl) {
      throw new ForbiddenException({
        code: 'CSRF_ORIGIN_INVALID',
        message: 'El origen de la solicitud no está autorizado.',
      });
    }
  }

  private refreshCookieOptions(includeMaxAge = true) {
    return {
      httpOnly: true,
      secure: envs.nodeEnv === 'production',
      sameSite:
        envs.nodeEnv === 'production' ? ('none' as const) : ('lax' as const),
      path: '/api/v1/auth',
      ...(includeMaxAge ? { maxAge: REFRESH_TOKEN_TTL_MS } : {}),
    };
  }

  private async createRefreshTokenSession(
    values: Pick<
      RefreshTokenSession,
      | 'subjectType'
      | 'ownerId'
      | 'employeeId'
      | 'restaurantId'
      | 'employeeTokenVersion'
    >,
    manager?: EntityManager,
  ) {
    const repository = manager
      ? manager.getRepository(RefreshTokenSession)
      : this.refreshTokenSessionRepository;
    const now = new Date();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const refreshToken = randomBytes(48).toString('base64url');
      try {
        const session = await repository.save(
          repository.create({
            ...values,
            tokenHash: this.hashRefreshToken(refreshToken),
            expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
            revokedAt: null,
            replacedBySessionId: null,
          }),
        );
        return { sessionId: session.id, refreshToken };
      } catch (error) {
        if (!this.isUniqueViolation(error) || attempt === 2) throw error;
      }
    }

    throw new InternalServerErrorException('No se pudo crear la sesión.');
  }

  private async revokeActiveRefreshSessions(
    manager: EntityManager,
    session: RefreshTokenSession,
    now: Date,
  ) {
    const query = manager
      .getRepository(RefreshTokenSession)
      .createQueryBuilder()
      .update(RefreshTokenSession)
      .set({ revokedAt: now })
      .where('"subjectType" = :subjectType', {
        subjectType: session.subjectType,
      })
      .andWhere('"revokedAt" IS NULL');

    if (
      session.subjectType === RefreshTokenSubjectType.OWNER &&
      session.ownerId
    ) {
      query.andWhere('"ownerId" = :ownerId', { ownerId: session.ownerId });
    } else if (
      session.subjectType === RefreshTokenSubjectType.STAFF &&
      session.employeeId
    ) {
      query.andWhere('"employeeId" = :employeeId', {
        employeeId: session.employeeId,
      });
    }

    await query.execute();
  }

  private async revokeOwnerRefreshSessions(
    manager: EntityManager,
    ownerId: string,
    now: Date,
  ) {
    await manager
      .getRepository(RefreshTokenSession)
      .createQueryBuilder()
      .update(RefreshTokenSession)
      .set({ revokedAt: now })
      .where('"subjectType" = :subjectType', {
        subjectType: RefreshTokenSubjectType.OWNER,
      })
      .andWhere('"ownerId" = :ownerId', { ownerId })
      .andWhere('"revokedAt" IS NULL')
      .execute();
  }

  private async createStaffAccessToken(employee: Employee) {
    return this.jwtService.signAsync(
      {
        sub: employee.id,
        restaurantId: employee.restaurantId,
        type: 'staff',
        tokenVersion: employee.tokenVersion,
        role: employee.role,
      },
      { expiresIn: ACCESS_TOKEN_TTL },
    );
  }

  private async removeDeletedRestaurantImages(
    restaurantId: string,
    imagePublicIds: string[],
  ) {
    for (const imagePublicId of new Set(imagePublicIds)) {
      try {
        const removed = await this.cloudinaryService.removeRestaurantImage(
          restaurantId,
          imagePublicId,
        );
        if (!removed) {
          this.logger.warn(
            `Cloudinary no confirmó la eliminación de una imagen de la cuenta eliminada del restaurante ${restaurantId}.`,
          );
        }
      } catch (error) {
        const details = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `No se pudo eliminar una imagen externa de la cuenta eliminada del restaurante ${restaurantId}: ${details}`,
        );
      }
    }
  }

  private hashDestructiveActionOtp(
    ownerId: string,
    action: DestructiveAction,
    code: string,
  ) {
    return createHmac('sha256', envs.emailVerificationCodeSecret)
      .update(`${ownerId}:${action}:${code}`)
      .digest('hex');
  }

  private hashRefreshToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private throwInvalidRefreshSession(): never {
    throw new UnauthorizedException({
      code: 'REFRESH_SESSION_INVALID',
      message: 'La sesión de renovación no es válida o venció.',
    });
  }

  private buildOnboardingState(user: User, restaurant: Restaurant | null) {
    if (!restaurant) {
      return { step: 2, completed: false, restaurantId: null };
    }

    if (!user.isVerify) {
      return { step: 3, completed: false, restaurantId: restaurant.id };
    }

    return { step: null, completed: true, restaurantId: restaurant.id };
  }

  private toUserResponse(user: User) {
    return {
      id: user.id,
      name: user.fullName,
      email: user.email,
      image: user.profileImage ?? null,
      emailVerified: user.isVerify,
      hasLocalPassword: Boolean(user.password),
    };
  }

  private toRestaurantResponse(restaurant: Restaurant) {
    return {
      id: restaurant.id,
      name: restaurant.name,
      countryCode: restaurant.countryCode,
      currencyCode: restaurant.currencyCode,
      timezone: restaurant.timezone,
      address: restaurant.address ?? null,
      phone: restaurant.phone ?? null,
      businessEmail: restaurant.businessEmail ?? null,
      taxId: restaurant.taxId ?? null,
      image: restaurant.imageUrl ?? null,
      createdAt: restaurant.createdAt,
      updatedAt: restaurant.updatedAt,
    };
  }

  private throwInvalidCredentials(): never {
    throw new UnauthorizedException({
      code: 'INVALID_CREDENTIALS',
      message: 'Correo electrónico o contraseña incorrectos.',
    });
  }

  private async throwRegistrationConflict(user: User): Promise<never> {
    if (!user.password) {
      const googleIdentity = await this.authIdentityRepository.findOne({
        where: { userId: user.id, provider: GOOGLE_PROVIDER },
      });

      if (googleIdentity) {
        throw new ConflictException({
          code: 'AUTH_METHOD_CONFLICT',
          message:
            'Este correo ya está registrado con Google. Iniciá sesión utilizando Google.',
        });
      }
    }

    if (!user.isVerify) {
      throw new ConflictException({
        code: EMAIL_VERIFICATION_REQUIRED,
        message:
          'Este correo ya está registrado y pendiente de verificación. Revisá tu correo o solicitá un reenvío.',
      });
    }

    throw new ConflictException(`El email ${user.email} ya está registrado.`);
  }

  private async sendInitialVerificationEmail(user: User): Promise<void> {
    try {
      await this.sendVerificationCodeEmail(user, false);
    } catch {
      throw new ServiceUnavailableException(
        'No se pudo enviar el código de verificación. Podés solicitar un reenvío más tarde.',
      );
    }
  }

  private async sendPasswordResetEmail(user: User): Promise<boolean> {
    const resetToken = await this.issuePasswordResetToken(user.id);
    if (!resetToken) {
      return false;
    }

    try {
      await this.emailService.sendPasswordResetEmail({
        toEmail: user.email,
        toName: user.fullName,
        token: resetToken.token,
      });
      return this.activatePasswordResetToken(resetToken.id, user.id);
    } catch (error) {
      await this.invalidatePasswordResetToken(resetToken.id);
      throw error;
    }
  }

  private async issuePasswordResetToken(
    userId: string,
  ): Promise<{ id: string; token: string } | null> {
    return this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const tokenRepository = manager.getRepository(PasswordResetToken);
      const user = await userRepository.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user || !user.isActive || !user.password) {
        return null;
      }

      const now = new Date();
      await tokenRepository
        .createQueryBuilder()
        .update(PasswordResetToken)
        .set({ invalidatedAt: now })
        .where('"expiresAt" <= :now', { now })
        .andWhere('"usedAt" IS NULL')
        .andWhere('"invalidatedAt" IS NULL')
        .execute();

      const latestToken = await tokenRepository.findOne({
        where: { userId },
        order: { createdAt: 'DESC' },
      });
      const requestsInWindow = await tokenRepository.count({
        where: {
          userId,
          createdAt: MoreThan(new Date(now.getTime() - 60 * 60 * 1000)),
        },
      });

      if (
        (latestToken &&
          !latestToken.invalidatedAt &&
          !latestToken.usedAt &&
          now.getTime() - latestToken.createdAt.getTime() <
            PASSWORD_RESET_COOLDOWN_MS) ||
        requestsInWindow >= MAX_PASSWORD_RESET_REQUESTS_PER_HOUR
      ) {
        return null;
      }

      const token = randomBytes(32).toString('hex');
      const resetToken = tokenRepository.create({
        userId,
        tokenHash: this.hashPasswordResetToken(token),
        expiresAt: new Date(now.getTime() + PASSWORD_RESET_TOKEN_TTL_MS),
      });
      const savedToken = await tokenRepository.save(resetToken);

      return { id: savedToken.id, token };
    });
  }

  private async activatePasswordResetToken(
    tokenId: string,
    userId: string,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const tokenRepository = manager.getRepository(PasswordResetToken);
      const user = await userRepository.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user || !user.isActive || !user.password) {
        await tokenRepository.update(tokenId, { invalidatedAt: new Date() });
        return false;
      }

      const resetToken = await tokenRepository.findOne({
        where: { id: tokenId, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!resetToken || resetToken.invalidatedAt) {
        return false;
      }

      const now = new Date();
      if (resetToken.expiresAt <= now) {
        await tokenRepository.update(tokenId, { invalidatedAt: now });
        return false;
      }

      await tokenRepository
        .createQueryBuilder()
        .update(PasswordResetToken)
        .set({ invalidatedAt: now })
        .where('"userId" = :userId', { userId })
        .andWhere('"id" != :tokenId', { tokenId })
        .andWhere('"usedAt" IS NULL')
        .andWhere('"invalidatedAt" IS NULL')
        .execute();
      await tokenRepository.update(tokenId, { activatedAt: now });

      return true;
    });
  }

  private async invalidatePasswordResetToken(tokenId: string): Promise<void> {
    await this.passwordResetTokenRepository.update(tokenId, {
      invalidatedAt: new Date(),
    });
  }

  private hashPasswordResetToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async sendVerificationCodeEmail(
    user: User,
    isResend: boolean,
  ): Promise<boolean> {
    const verificationCode = await this.issueVerificationCode(
      user.id,
      isResend,
    );
    if (!verificationCode) {
      return false;
    }

    try {
      await this.emailService.sendVerificationCodeEmail({
        toEmail: user.email,
        toName: user.fullName,
        code: verificationCode.code,
      });
      return this.activateVerificationCode(verificationCode.id, user.id);
    } catch (error) {
      await this.invalidateVerificationCode(verificationCode.id);
      throw error;
    }
  }

  private async issueVerificationCode(
    userId: string,
    isResend: boolean,
  ): Promise<{ id: string; code: string } | null> {
    for (let attempt = 0; attempt < MAX_CODE_GENERATION_ATTEMPTS; attempt++) {
      try {
        const verificationCode = await this.tryIssueVerificationCode(
          userId,
          isResend,
        );
        if (!verificationCode) {
          return null;
        }

        return verificationCode;
      } catch (error) {
        if (!this.isUniqueViolation(error)) {
          throw error;
        }
      }
    }

    throw new ServiceUnavailableException(
      'No se pudo generar un código de verificación. Intentá nuevamente.',
    );
  }

  private async tryIssueVerificationCode(
    userId: string,
    isResend: boolean,
  ): Promise<{ id: string; code: string } | null> {
    return this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const tokenRepository = manager.getRepository(EmailVerificationToken);
      const user = await userRepository.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user || user.isVerify) {
        return null;
      }

      const now = new Date();
      await this.releaseExpiredCodeReservations(tokenRepository, now);

      const latestToken = await tokenRepository.findOne({
        where: { userId },
        order: { createdAt: 'DESC' },
      });
      if (isResend) {
        const hourlyTokenCount = await tokenRepository.count({
          where: {
            userId,
            isResend: true,
            createdAt: MoreThan(new Date(now.getTime() - 60 * 60 * 1000)),
          },
        });

        if (
          (latestToken &&
            !latestToken.invalidatedAt &&
            !latestToken.usedAt &&
            now.getTime() - latestToken.createdAt.getTime() <
              RESEND_COOLDOWN_MS) ||
          hourlyTokenCount >= MAX_RESENDS_PER_HOUR
        ) {
          return null;
        }
      }

      let code = '';
      let codeHash = '';
      let codeFingerprint = '';
      let foundDifferentCode = false;
      for (let attempt = 0; attempt < MAX_CODE_GENERATION_ATTEMPTS; attempt++) {
        code = randomInt(0, 1_000_000).toString().padStart(6, '0');
        codeHash = this.hashVerificationCode(userId, code);
        codeFingerprint = this.hashVerificationCodeFingerprint(code);

        if (
          codeHash !== latestToken?.codeHash &&
          codeFingerprint !== latestToken?.codeFingerprint
        ) {
          foundDifferentCode = true;
          break;
        }
      }

      if (!foundDifferentCode || !code || !codeHash || !codeFingerprint) {
        throw new ServiceUnavailableException(
          'No se pudo generar un código de verificación. Intentá nuevamente.',
        );
      }

      const verificationToken = tokenRepository.create({
        userId,
        codeHash,
        codeFingerprint,
        expiresAt: new Date(now.getTime() + VERIFICATION_CODE_TTL_MS),
        isResend,
      });
      const savedToken = await tokenRepository.save(verificationToken);

      return { id: savedToken.id, code };
    });
  }

  private async releaseExpiredCodeReservations(
    tokenRepository: Repository<EmailVerificationToken>,
    now: Date,
  ): Promise<void> {
    await tokenRepository
      .createQueryBuilder()
      .update(EmailVerificationToken)
      .set({ invalidatedAt: now })
      .where('"expiresAt" <= :now', { now })
      .andWhere('"usedAt" IS NULL')
      .andWhere('"invalidatedAt" IS NULL')
      .execute();

    await tokenRepository
      .createQueryBuilder()
      .update(EmailVerificationToken)
      .set({ invalidatedAt: now })
      .where('"codeFingerprint" IS NULL')
      .andWhere('"usedAt" IS NULL')
      .andWhere('"invalidatedAt" IS NULL')
      .execute();
  }

  private async activateVerificationCode(
    codeId: string,
    userId: string,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const userRepository = manager.getRepository(User);
      const tokenRepository = manager.getRepository(EmailVerificationToken);
      const user = await userRepository.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!user || user.isVerify) {
        await tokenRepository.update(codeId, { invalidatedAt: new Date() });
        return false;
      }

      const verificationCode = await tokenRepository.findOne({
        where: { id: codeId, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!verificationCode || verificationCode.invalidatedAt) {
        return false;
      }

      const now = new Date();
      if (verificationCode.expiresAt <= now) {
        await tokenRepository.update(codeId, { invalidatedAt: now });
        return false;
      }

      await tokenRepository
        .createQueryBuilder()
        .update(EmailVerificationToken)
        .set({ invalidatedAt: now })
        .where('"userId" = :userId', { userId })
        .andWhere('"id" != :codeId', { codeId })
        .andWhere('"usedAt" IS NULL')
        .andWhere('"invalidatedAt" IS NULL')
        .execute();
      await tokenRepository.update(codeId, { activatedAt: now });

      return true;
    });
  }

  private async invalidateVerificationCode(codeId: string): Promise<void> {
    await this.verificationTokenRepository.update(codeId, {
      invalidatedAt: new Date(),
    });
  }

  private async countRecentVerificationAttempts(
    tokenRepository: Repository<EmailVerificationToken>,
    userId: string,
    now: Date,
  ): Promise<number> {
    const result = await tokenRepository
      .createQueryBuilder('verificationCode')
      .select('COALESCE(SUM("verificationCode"."attemptCount"), 0)', 'total')
      .where('"verificationCode"."userId" = :userId', { userId })
      .andWhere('"verificationCode"."createdAt" > :windowStart', {
        windowStart: new Date(now.getTime() - 60 * 60 * 1000),
      })
      .getRawOne<{ total: string }>();

    return Number(result?.total ?? 0);
  }

  private hashVerificationCode(userId: string, code: string): string {
    return createHmac('sha256', envs.emailVerificationCodeSecret)
      .update(`${userId}:${code}`)
      .digest('hex');
  }

  private hashVerificationCodeFingerprint(code: string): string {
    return createHmac('sha256', envs.emailVerificationCodeSecret)
      .update(`otp-reservation:${code}`)
      .digest('hex');
  }

  private matchesVerificationCode(
    storedCodeHash: string,
    submittedCodeHash: string,
  ): boolean {
    const storedBuffer = Buffer.from(storedCodeHash, 'hex');
    const submittedBuffer = Buffer.from(submittedCodeHash, 'hex');

    return (
      storedBuffer.length === submittedBuffer.length &&
      timingSafeEqual(storedBuffer, submittedBuffer)
    );
  }

  private throwEmailVerificationRequired(): never {
    throw new ForbiddenException({
      code: EMAIL_VERIFICATION_REQUIRED,
      message: 'Debés verificar tu correo electrónico para continuar.',
    });
  }

  private async verifyGoogleIdToken(idToken: string) {
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: envs.googleClientId,
      });
      const payload = ticket.getPayload();

      if (
        !payload?.sub ||
        !payload.email ||
        payload.email_verified !== true ||
        !payload.iss ||
        !GOOGLE_ISSUERS.has(payload.iss)
      ) {
        throw new UnauthorizedException('ID token de Google inválido');
      }

      return {
        sub: payload.sub,
        email: this.normalizeEmail(payload.email),
        fullName: payload.name?.trim() || payload.email,
        profileImage: payload.picture,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      throw new UnauthorizedException('ID token de Google inválido');
    }
  }

  private async findGoogleIdentity(providerUserId: string) {
    return this.authIdentityRepository.findOne({
      where: { provider: GOOGLE_PROVIDER, providerUserId },
      relations: { user: true },
    });
  }

  private getIdentityUser(identity: AuthIdentity): User {
    if (!identity.user) {
      throw new InternalServerErrorException(
        'La identidad de autenticación no tiene un usuario asociado',
      );
    }

    return identity.user;
  }

  private async createGoogleUser(googleUser: {
    sub: string;
    email: string;
    fullName: string;
    profileImage?: string;
  }): Promise<{ user: User; created: boolean }> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const identityRepository = manager.getRepository(AuthIdentity);
        const userRepository = manager.getRepository(User);

        const existingIdentity = await identityRepository.findOne({
          where: {
            provider: GOOGLE_PROVIDER,
            providerUserId: googleUser.sub,
          },
          relations: { user: true },
        });
        if (existingIdentity) {
          return {
            user: this.getIdentityUser(existingIdentity),
            created: false,
          };
        }

        const existingUser = await userRepository
          .createQueryBuilder('user')
          .where('LOWER("user"."email") = :email', {
            email: googleUser.email,
          })
          .getOne();
        if (existingUser) {
          throw new ConflictException(
            'El email ya está registrado con otro método de autenticación',
          );
        }

        const user = userRepository.create({
          fullName: googleUser.fullName,
          email: googleUser.email,
          profileImage: googleUser.profileImage,
          isVerify: false,
        });
        const savedUser = await userRepository.save(user);

        const identity = identityRepository.create({
          userId: savedUser.id,
          provider: GOOGLE_PROVIDER,
          providerUserId: googleUser.sub,
        });
        await identityRepository.save(identity);

        return { user: savedUser, created: true };
      });
    } catch (error) {
      if (
        error instanceof ConflictException ||
        !this.isUniqueViolation(error)
      ) {
        throw error;
      }

      const existingIdentity = await this.findGoogleIdentity(googleUser.sub);
      if (existingIdentity) {
        return { user: this.getIdentityUser(existingIdentity), created: false };
      }

      throw new ConflictException(
        'El email ya está registrado con otro método de autenticación',
      );
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === '23505'
    );
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }
}
