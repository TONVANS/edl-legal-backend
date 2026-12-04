import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminJwtGuard } from '../../common/guards/admin-jwt.guard';
import { getRequestMeta } from '../../common/utils/request-meta';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
} from './auth.constants';
import { AuthService } from './auth.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import type { AdminProfile, AuthSession } from './interfaces';

interface AuthResponse {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  /** ISO timestamp; the client must sign out at this point. */
  sessionExpiresAt: string;
  user: AdminProfile;
}

@ApiTags('auth')
@Controller('api/v1/auth')
export class AuthController {
  private readonly cookieSecure: boolean;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.cookieSecure = config.getOrThrow<boolean>('COOKIE_SECURE');
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Admin login with username and password' })
  @ApiOkResponse({
    description: 'Authentication successful, tokens returned and cookies set',
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid credentials or inactive account',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const session = await this.auth.login(
      dto.username,
      dto.password,
      getRequestMeta(req),
    );
    return this.respond(res, session);
  }

  @Post('refresh')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Refresh access token using refresh token cookie or body',
  })
  @ApiOkResponse({ description: 'New access token issued' })
  @ApiUnauthorizedResponse({
    description: 'Refresh token invalid, expired, or revoked',
  })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    const token = this.readRefreshToken(dto, req);
    if (!token) {
      throw new UnauthorizedException('Refresh token required');
    }
    const session = await this.auth.refresh(token, getRequestMeta(req));
    return this.respond(res, session);
  }

  @Post('logout')
  @HttpCode(200)
  @ApiBearerAuth('admin')
  @UseGuards(AdminJwtGuard)
  @ApiOperation({ summary: 'Logout and revoke refresh token' })
  @ApiOkResponse({
    description: 'Logged out successfully, auth cookies cleared',
  })
  async logout(
    @CurrentUser('id') adminId: string,
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: true }> {
    await this.auth.logout(
      adminId,
      this.readRefreshToken(dto, req),
      getRequestMeta(req),
    );
    res.clearCookie(ACCESS_COOKIE, this.cookieOptions('/'));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions(REFRESH_COOKIE_PATH));
    return { success: true };
  }

  @Get('me')
  @ApiBearerAuth('admin')
  @UseGuards(AdminJwtGuard)
  @ApiOperation({ summary: 'Get current authenticated admin user profile' })
  @ApiOkResponse({ description: 'Admin user profile details' })
  me(@CurrentUser('id') adminId: string): Promise<AdminProfile> {
    return this.auth.getProfile(adminId);
  }

  @Patch('me/password')
  @HttpCode(200)
  @ApiBearerAuth('admin')
  @UseGuards(AdminJwtGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Change current admin password (revokes other active sessions)',
  })
  @ApiOkResponse({ description: 'Password changed successfully' })
  async changePassword(
    @CurrentUser('id') adminId: string,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: true }> {
    await this.auth.changePassword(
      adminId,
      dto.currentPassword,
      dto.newPassword,
      getRequestMeta(req),
    );
    // Refresh tokens are revoked: drop the cookies, the client must log in again.
    res.clearCookie(ACCESS_COOKIE, this.cookieOptions('/'));
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions(REFRESH_COOKIE_PATH));
    return { success: true };
  }

  private respond(res: Response, session: AuthSession): AuthResponse {
    res.cookie(ACCESS_COOKIE, session.accessToken, {
      ...this.cookieOptions('/'),
      maxAge: session.accessTokenExpiresIn * 1000,
    });
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      ...this.cookieOptions(REFRESH_COOKIE_PATH),
      maxAge: Math.max(0, session.sessionExpiresAt.getTime() - Date.now()),
    });
    return {
      accessToken: session.accessToken,
      accessTokenExpiresIn: session.accessTokenExpiresIn,
      refreshToken: session.refreshToken,
      sessionExpiresAt: session.sessionExpiresAt.toISOString(),
      user: session.user,
    };
  }

  private cookieOptions(path: string): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.cookieSecure,
      path,
    };
  }

  private readRefreshToken(
    dto: RefreshTokenDto,
    req: Request,
  ): string | undefined {
    if (dto.refreshToken) {
      return dto.refreshToken;
    }
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const fromCookie = cookies?.[REFRESH_COOKIE];
    return typeof fromCookie === 'string' && fromCookie.length > 0
      ? fromCookie
      : undefined;
  }
}
