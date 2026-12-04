import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { parseDurationSeconds } from '../../common/utils/duration';
import type { RequestMeta } from '../../common/utils/request-meta';
import { AdminUser } from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { ADMIN_TOKEN_TYPE } from './auth.constants';
import type { AdminJwtPayload, AdminProfile, AuthSession } from './interfaces';
import { RefreshTokenService } from './refresh-token.service';

const INVALID_CREDENTIALS = 'Invalid username or password';

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private readonly accessTtlSeconds: number;
  /** Hash verified for unknown usernames so timing does not reveal them. */
  private dummyHash = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.accessTtlSeconds = parseDurationSeconds(
      config.getOrThrow<string>('JWT_ADMIN_ACCESS_TTL'),
    );
  }

  async onModuleInit(): Promise<void> {
    this.dummyHash = await argon2.hash('dummy-password-for-timing', {
      type: argon2.argon2id,
    });
  }

  async login(
    username: string,
    password: string,
    meta: RequestMeta,
  ): Promise<AuthSession> {
    // Usernames are stored lower-cased (admin-users service and seed).
    username = username.trim().toLowerCase();
    const admin = await this.prisma.adminUser.findUnique({
      where: { username },
    });

    // Always run one argon2 verification so the response time does not
    // reveal whether the username exists.
    const passwordOk = await this.verifyPassword(
      admin?.passwordHash ?? this.dummyHash,
      password,
    );

    if (!admin) {
      // document_logs requires an actor, so unknown usernames are only logged.
      this.logger.warn(
        `Login failed for unknown username ${JSON.stringify(
          username.slice(0, 50),
        )} from ${meta.ipAddress ?? 'unknown ip'}`,
      );
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (!passwordOk || !admin.isActive) {
      this.audit.log({
        action: AuditAction.LOGIN_FAILED,
        adminId: admin.id,
        details: { reason: passwordOk ? 'inactive' : 'bad_password' },
        ...meta,
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const refresh = await this.refreshTokens.issue(admin.id, meta);
    this.audit.log({ action: AuditAction.LOGIN, adminId: admin.id, ...meta });
    return this.buildSession(admin, refresh.token, refresh.expiresAt);
  }

  async refresh(rawToken: string, meta: RequestMeta): Promise<AuthSession> {
    const rotated = await this.refreshTokens.rotate(rawToken, meta);
    return this.buildSession(rotated.admin, rotated.token, rotated.expiresAt);
  }

  async logout(
    adminId: string,
    rawRefreshToken: string | undefined,
    meta: RequestMeta,
  ): Promise<void> {
    if (rawRefreshToken) {
      await this.refreshTokens.revokeFamilyOfToken(rawRefreshToken, adminId);
    }
    this.audit.log({ action: AuditAction.LOGOUT, adminId, ...meta });
  }

  async getProfile(adminId: string): Promise<AdminProfile> {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException();
    }
    return this.toProfile(admin);
  }

  /**
   * Self-service password change. Revokes every refresh token of the admin,
   * so all sessions (including this one) must log in again.
   */
  async changePassword(
    adminId: string,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<void> {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException();
    }
    if (!(await this.verifyPassword(admin.passwordHash, currentPassword))) {
      // 400 (not 401): the session itself is valid, clients must not treat
      // this as an expired token.
      throw new BadRequestException('Current password is incorrect');
    }
    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
    // Update and revocation commit together or not at all.
    await this.prisma.$transaction(async (tx) => {
      await tx.adminUser.update({
        where: { id: adminId },
        data: { passwordHash },
      });
      await this.refreshTokens.revokeAllForAdmin(adminId, tx);
    });
    await this.audit.logAndWait({
      action: AuditAction.USER_UPDATE,
      adminId,
      details: { passwordChanged: true },
      ...meta,
    });
  }

  /** The access token never outlives the session (= its refresh family). */
  private async buildSession(
    admin: AdminUser,
    refreshToken: string,
    sessionExpiresAt: Date,
  ): Promise<AuthSession> {
    const payload: AdminJwtPayload = {
      sub: admin.id,
      role: admin.role,
      typ: ADMIN_TOKEN_TYPE,
    };
    const secondsLeft = Math.floor(
      (sessionExpiresAt.getTime() - Date.now()) / 1000,
    );
    const expiresIn = Math.max(1, Math.min(this.accessTtlSeconds, secondsLeft));
    return {
      accessToken: await this.jwt.signAsync(payload, { expiresIn }),
      accessTokenExpiresIn: expiresIn,
      refreshToken,
      sessionExpiresAt,
      user: this.toProfile(admin),
    };
  }

  /** Never exposes passwordHash. */
  private toProfile(admin: AdminUser): AdminProfile {
    return {
      id: admin.id,
      username: admin.username,
      fullName: admin.fullName,
      email: admin.email,
      role: admin.role,
    };
  }

  private async verifyPassword(
    hash: string,
    password: string,
  ): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false; // malformed hash
    }
  }
}
