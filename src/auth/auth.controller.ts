import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { UpdateAuthDto } from './dto/update-auth.dto.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { GoogleAuthDto } from './dto/google-auth.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResendVerificationDto } from './dto/resend-verification.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { UpdateAuthenticatedProfileDto } from './dto/update-authenticated-profile.dto.js';
import { User } from './entities/user.entity.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { DeleteAccountDto } from './dto/delete-account.dto.js';
import { RequestDestructiveActionOtpDto } from './dto/request-destructive-action-otp.dto.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { Logger } from '@nestjs/common';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly realtime: RealtimeService,
  ) {}

  @Post('register')
  create(@Body() createUserDto: CreateUserDto) {
    return this.authService.create(createUserDto);
  }

  @Post('google')
  async authenticateWithGoogle(
    @Body() googleAuthDto: GoogleAuthDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.authenticateWithGoogle(
      googleAuthDto.idToken,
    );
    this.authService.setRefreshCookie(response, session.refreshToken);
    return session.response;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() request: { user: User }) {
    return this.authService.getAuthenticatedSession(request.user);
  }

  @Post('destructive-actions/otp')
  @UseGuards(JwtAuthGuard)
  requestDestructiveActionOtp(
    @Req() request: { user: User },
    @Body() dto: RequestDestructiveActionOtpDto,
  ) {
    return this.authService.requestDestructiveActionOtp(
      request.user.id,
      dto.action,
    );
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  updateAuthenticatedProfile(
    @Req() request: { user: User },
    @Body() updateProfileDto: UpdateAuthenticatedProfileDto,
  ) {
    return this.authService.updateAuthenticatedProfile(
      request.user.id,
      updateProfileDto,
    );
  }

  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async deleteMyAccount(
    @Req() request: { user: User },
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { restaurantId } = await this.authService.deleteAuthenticatedAccount(
      request.user.id,
      dto,
    );
    this.authService.clearRefreshCookie(response);

    if (restaurantId) {
      try {
        this.realtime.disconnectRestaurantConnections(restaurantId);
      } catch (error) {
        const details = error instanceof Error ? error.stack : String(error);
        this.logger.error(
          `La cuenta se eliminó, pero no se pudieron desconectar todas las sesiones en tiempo real del restaurante ${restaurantId}.`,
          details,
        );
      }
    }
  }

  @Patch('me/password')
  @UseGuards(JwtAuthGuard)
  async changeAuthenticatedPassword(
    @Req() request: { user: User },
    @Body() changePasswordDto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.changeAuthenticatedPassword(
      request.user.id,
      changePasswordDto,
    );
    this.authService.clearRefreshCookie(response);
    return result;
  }

  @Post('login')
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.login(
      loginDto.email,
      loginDto.password,
    );
    this.authService.setRefreshCookie(response, session.refreshToken);
    return session.response;
  }

  @Post('refresh')
  async refresh(
    @Req() request: Request & { cookies?: Record<string, string | undefined> },
    @Res({ passthrough: true }) response: Response,
  ) {
    this.authService.assertTrustedRefreshOrigin(request);
    const session = await this.authService.refresh(
      request.cookies?.ristio_refresh_token ?? '',
    );
    this.authService.setRefreshCookie(response, session.refreshToken);
    return { accessToken: session.accessToken, tokenType: session.tokenType };
  }

  @Post('logout')
  async logout(
    @Req() request: Request & { cookies?: Record<string, string | undefined> },
    @Res({ passthrough: true }) response: Response,
  ) {
    this.authService.assertTrustedRefreshOrigin(request);
    await this.authService.logout(request.cookies?.ristio_refresh_token);
    this.authService.clearRefreshCookie(response);
    return { loggedOut: true };
  }

  @Post('forgot-password')
  forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    return this.authService.forgotPassword(forgotPasswordDto.email);
  }

  @Post('reset-password')
  resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(
      resetPasswordDto.token,
      resetPasswordDto.newPassword,
    );
  }

  @Post('verify-email')
  verifyEmail(@Body() verifyEmailDto: VerifyEmailDto) {
    return this.authService.verifyEmail(
      verifyEmailDto.email,
      verifyEmailDto.code,
    );
  }

  @Post('resend-verification')
  resendVerification(@Body() resendVerificationDto: ResendVerificationDto) {
    return this.authService.resendVerification(resendVerificationDto.email);
  }

  @Get()
  findAll() {
    return this.authService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.authService.findOne(+id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateAuthDto: UpdateAuthDto) {
    return this.authService.update(+id, updateAuthDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.authService.remove(+id);
  }
}
