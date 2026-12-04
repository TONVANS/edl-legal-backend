import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { parseDurationSeconds } from '../../common/utils/duration';
import type { RequestMeta } from '../../common/utils/request-meta';
import { AdminUser, Prisma } from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

const INVALID_REFRESH_TOKEN = 'Invalid refresh token';

export interface IssuedRefreshToken {
  /** Raw token: only ever returned to the client, never stored. */
  token: string;
  expiresAt: Date;
  familyId: string;
}

export interface RotatedRefreshToken {
  admin: AdminUser;
  token: string;
  expiresAt: Date;
}

/** Thrown inside the rotation transaction when the conditional revoke lost. */
class ConcurrentRotationError extends Error {}

@Injectable()
export class RefreshTokenService {
  private readonly sessionTtlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.sessionTtlMs =
      parseDurationSeconds(config.getOrThrow<string>('ADMIN_SESSION_TTL')) *
      1000;
  }

  static hash(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  /** Starts a new token family (one per login), alive for ADMIN_SESSION_TTL. */
  async issue(adminId: string, meta: RequestMeta): Promise<IssuedRefreshToken> {
    const familyId = randomUUID();
    const { token, expiresAt } = await this.create(
      this.prisma,
      adminId,
      familyId,
      randomUUID(),
      new Date(Date.now() + this.sessionTtlMs),
      meta,
    );
    return { token, expiresAt, familyId };
  }

  /**
   * Exchanges a refresh token for a new one in the same family. The successor
   * inherits the family's expiry, so refreshing never extends the session
   * past ADMIN_SESSION_TTL from login. Presenting a revoked token (or losing a concurrent rotation) is treated as theft and
   * revokes the whole family.
   */
  async rotate(
    rawToken: string,
    meta: RequestMeta,
  ): Promise<RotatedRefreshToken> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: RefreshTokenService.hash(rawToken) },
      include: { admin: true },
    });

    if (!record || record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException(INVALID_REFRESH_TOKEN);
    }
    if (record.revokedAt) {
      // Only a token that was rotated (has a successor) is a real replay;
      // one revoked by logout or deactivation is just a dead token.
      return this.rejectReuse(record, meta, record.replacedById !== null);
    }
    if (!record.admin.isActive) {
      await this.revokeFamily(record.familyId);
      throw new UnauthorizedException(INVALID_REFRESH_TOKEN);
    }

    const newId = randomUUID();
    try {
      const next = await this.prisma.$transaction(async (tx) => {
        // Conditional update: of two concurrent refreshes with the same
        // token only one can flip revokedAt from NULL.
        const { count } = await tx.refreshToken.updateMany({
          where: { id: record.id, revokedAt: null },
          data: { revokedAt: new Date(), replacedById: newId },
        });
        if (count !== 1) {
          throw new ConcurrentRotationError();
        }
        // min(): tokens issued under an older, longer TTL are pulled in too.
        const expiresAt = new Date(
          Math.min(record.expiresAt.getTime(), Date.now() + this.sessionTtlMs),
        );
        return this.create(
          tx,
          record.adminId,
          record.familyId,
          newId,
          expiresAt,
          meta,
        );
      });
      return { admin: record.admin, ...next };
    } catch (error) {
      if (error instanceof ConcurrentRotationError) {
        // We lost the race: audit only if the winner rotated the token (not
        // if a logout / deactivation revoked it in the meantime).
        const current = await this.prisma.refreshToken.findUnique({
          where: { id: record.id },
          select: { replacedById: true },
        });
        return this.rejectReuse(record, meta, current?.replacedById != null);
      }
      throw error;
    }
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Used when an admin is deactivated, changes role or password. Pass the
   * transaction client to make the revocation atomic with the change.
   */
  async revokeAllForAdmin(
    adminId: string,
    db: Pick<Prisma.TransactionClient, 'refreshToken'> = this.prisma,
  ): Promise<void> {
    await db.refreshToken.updateMany({
      where: { adminId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Logout: revokes the family of `rawToken` if it belongs to `adminId`. */
  async revokeFamilyOfToken(rawToken: string, adminId: string): Promise<void> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: RefreshTokenService.hash(rawToken) },
    });
    if (record && record.adminId === adminId) {
      await this.revokeFamily(record.familyId);
    }
  }

  private async rejectReuse(
    record: { id: string; adminId: string; familyId: string },
    meta: RequestMeta,
    auditReuse: boolean,
  ): Promise<never> {
    await this.revokeFamily(record.familyId);
    if (auditReuse) {
      this.audit.log({
        action: AuditAction.TOKEN_REUSE,
        adminId: record.adminId,
        details: { familyId: record.familyId, tokenId: record.id },
        ...meta,
      });
    }
    throw new UnauthorizedException(INVALID_REFRESH_TOKEN);
  }

  private async create(
    db: Pick<PrismaService, 'refreshToken'>,
    adminId: string,
    familyId: string,
    id: string,
    expiresAt: Date,
    meta: RequestMeta,
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(48).toString('base64url');
    await db.refreshToken.create({
      data: {
        id,
        adminId,
        tokenHash: RefreshTokenService.hash(token),
        familyId,
        expiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });
    return { token, expiresAt };
  }
}
