import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { RefreshTokenService } from './refresh-token.service';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const FAMILY_ID = '22222222-2222-4222-8222-222222222222';
const TOKEN_ID = '33333333-3333-4333-8333-333333333333';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SESSION_MS = 8 * HOUR_MS;
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

interface StoredToken {
  id: string;
  adminId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  admin: { id: string; isActive: boolean };
}

function storedToken(overrides: Partial<StoredToken> = {}): StoredToken {
  return {
    id: TOKEN_ID,
    adminId: ADMIN_ID,
    tokenHash: sha256('presented'),
    familyId: FAMILY_ID,
    expiresAt: new Date(Date.now() + DAY_MS),
    revokedAt: null,
    replacedById: null,
    admin: { id: ADMIN_ID, isActive: true },
    ...overrides,
  };
}

const FAMILY_REVOKE = {
  where: { familyId: FAMILY_ID, revokedAt: null },
  data: { revokedAt: expect.any(Date) as unknown },
};

describe('RefreshTokenService', () => {
  let findUnique: jest.Mock;
  let updateMany: jest.Mock;
  let create: jest.Mock;
  let audit: { log: jest.Mock };
  let service: RefreshTokenService;

  beforeEach(() => {
    findUnique = jest.fn();
    updateMany = jest.fn().mockResolvedValue({ count: 1 });
    create = jest.fn().mockResolvedValue({});
    audit = { log: jest.fn() };
    const prisma: {
      refreshToken: Record<string, jest.Mock>;
      $transaction: jest.Mock;
    } = {
      refreshToken: { findUnique, updateMany, create },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
    );
    const config = {
      getOrThrow: jest.fn().mockReturnValue('8h'),
    } as unknown as ConfigService;
    service = new RefreshTokenService(
      prisma as unknown as PrismaService,
      config,
      audit as unknown as AuditService,
    );
  });

  describe('issue', () => {
    it('stores only the sha256 hash of a 48-byte base64url token', async () => {
      const issued = await service.issue(ADMIN_ID, {
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
      });

      expect(issued.token).toMatch(/^[A-Za-z0-9_-]{64}$/); // 48 bytes
      const data = (
        create.mock.calls[0] as [
          { data: { tokenHash: string; familyId: string } },
        ]
      )[0].data;
      expect(data.tokenHash).toBe(sha256(issued.token));
      expect(JSON.stringify(create.mock.calls)).not.toContain(issued.token);
      expect(data.familyId).toBe(issued.familyId);
      expect(issued.familyId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('expires after ADMIN_SESSION_TTL and records ip/user agent', async () => {
      const before = Date.now();
      const issued = await service.issue(ADMIN_ID, {
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
      });

      const ttl = issued.expiresAt.getTime() - before;
      expect(ttl).toBeGreaterThanOrEqual(SESSION_MS);
      expect(ttl).toBeLessThan(SESSION_MS + 5000);
      expect(create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          adminId: ADMIN_ID,
          ipAddress: '10.0.0.1',
          userAgent: 'jest',
        }) as unknown,
      });
    });

    it('starts a new family for every login', async () => {
      const first = await service.issue(ADMIN_ID, {});
      const second = await service.issue(ADMIN_ID, {});
      expect(first.familyId).not.toBe(second.familyId);
      expect(first.token).not.toBe(second.token);
    });
  });

  describe('rotate', () => {
    it('looks the token up by its hash', async () => {
      findUnique.mockResolvedValue(storedToken());

      await service.rotate('presented', {});

      expect(findUnique).toHaveBeenCalledWith({
        where: { tokenHash: sha256('presented') },
        include: { admin: true },
      });
    });

    it('rotates in one transaction: revokes the old row, creates the successor in the same family', async () => {
      findUnique.mockResolvedValue(storedToken());

      const result = await service.rotate('presented', {
        ipAddress: '1.2.3.4',
      });

      const revoke = (
        updateMany.mock.calls[0] as [
          { where: unknown; data: { revokedAt: Date; replacedById: string } },
        ]
      )[0];
      expect(revoke.where).toEqual({ id: TOKEN_ID, revokedAt: null });
      expect(revoke.data.revokedAt).toBeInstanceOf(Date);

      const created = (
        create.mock.calls[0] as [
          {
            data: {
              id: string;
              familyId: string;
              tokenHash: string;
              adminId: string;
            };
          },
        ]
      )[0].data;
      expect(created.familyId).toBe(FAMILY_ID);
      expect(created.adminId).toBe(ADMIN_ID);
      expect(created.id).toBe(revoke.data.replacedById);
      expect(created.tokenHash).toBe(sha256(result.token));
      expect(result.token).not.toBe('presented');
      expect(result.admin.id).toBe(ADMIN_ID);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('keeps the family expiry: refreshing never extends the session', async () => {
      const expiresAt = new Date(Date.now() + HOUR_MS);
      findUnique.mockResolvedValue(storedToken({ expiresAt }));

      const result = await service.rotate('presented', {});

      expect(result.expiresAt).toEqual(expiresAt);
      expect(create).toHaveBeenCalledWith({
        data: expect.objectContaining({ expiresAt }) as unknown,
      });
    });

    it('caps a token issued under a longer TTL at ADMIN_SESSION_TTL from now', async () => {
      findUnique.mockResolvedValue(
        storedToken({ expiresAt: new Date(Date.now() + 7 * DAY_MS) }),
      );
      const before = Date.now();

      const result = await service.rotate('presented', {});

      const ttl = result.expiresAt.getTime() - before;
      expect(ttl).toBeGreaterThanOrEqual(SESSION_MS);
      expect(ttl).toBeLessThan(SESSION_MS + 5000);
    });

    it('rejects an unknown token with 401', async () => {
      findUnique.mockResolvedValue(null);

      await expect(service.rotate('nope', {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(create).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('rejects an expired token with 401 without rotating', async () => {
      findUnique.mockResolvedValue(
        storedToken({ expiresAt: new Date(Date.now() - 1000) }),
      );

      await expect(service.rotate('presented', {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(create).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('replay of a rotated token (replacedById set): revokes the family, audits TOKEN_REUSE once, 401', async () => {
      findUnique.mockResolvedValue(
        storedToken({ revokedAt: new Date(), replacedById: 'successor-id' }),
      );

      await expect(
        service.rotate('presented', {
          ipAddress: '9.9.9.9',
          userAgent: 'thief',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(FAMILY_REVOKE);
      expect(create).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith({
        action: AuditAction.TOKEN_REUSE,
        adminId: ADMIN_ID,
        details: { familyId: FAMILY_ID, tokenId: TOKEN_ID },
        ipAddress: '9.9.9.9',
        userAgent: 'thief',
      });
    });

    it('token revoked without rotation (logout / deactivation): revokes the family, 401, no TOKEN_REUSE', async () => {
      findUnique.mockResolvedValue(
        storedToken({ revokedAt: new Date(), replacedById: null }),
      );

      await expect(service.rotate('presented', {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(FAMILY_REVOKE);
      expect(create).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('lost concurrent rotation (rotated by the winner): revokes the family, audits TOKEN_REUSE', async () => {
      findUnique
        .mockResolvedValueOnce(storedToken()) // initial read: still valid
        .mockResolvedValueOnce({ replacedById: 'winner-successor' }); // re-read
      updateMany.mockResolvedValueOnce({ count: 0 }); // conditional revoke lost

      await expect(service.rotate('presented', {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      // 1st call: conditional revoke (lost). 2nd call: family revoke.
      expect(updateMany).toHaveBeenCalledTimes(2);
      expect(updateMany).toHaveBeenLastCalledWith(FAMILY_REVOKE);
      expect(create).not.toHaveBeenCalled(); // no successor token is created
      expect(audit.log).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.TOKEN_REUSE,
          adminId: ADMIN_ID,
        }),
      );
    });

    it('lost concurrent rotation (revoked by logout meanwhile): 401, family revoked, no TOKEN_REUSE', async () => {
      findUnique
        .mockResolvedValueOnce(storedToken())
        .mockResolvedValueOnce({ replacedById: null });
      updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.rotate('presented', {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect(updateMany).toHaveBeenLastCalledWith(FAMILY_REVOKE);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('revokes the family and rejects when the owner is inactive', async () => {
      findUnique.mockResolvedValue(
        storedToken({ admin: { id: ADMIN_ID, isActive: false } }),
      );

      await expect(service.rotate('presented', {})).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect(updateMany).toHaveBeenCalledWith(FAMILY_REVOKE);
      expect(create).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('propagates unexpected database errors from the transaction', async () => {
      findUnique.mockResolvedValue(storedToken());
      create.mockRejectedValue(new Error('db down'));

      await expect(service.rotate('presented', {})).rejects.toThrow('db down');
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('revocation helpers', () => {
    it('revokeFamily revokes every un-revoked token of the family', async () => {
      await service.revokeFamily(FAMILY_ID);

      expect(updateMany).toHaveBeenCalledWith(FAMILY_REVOKE);
    });

    it('revokeAllForAdmin revokes every un-revoked token of the admin', async () => {
      await service.revokeAllForAdmin(ADMIN_ID);

      expect(updateMany).toHaveBeenCalledWith({
        where: { adminId: ADMIN_ID, revokedAt: null },
        data: { revokedAt: expect.any(Date) as unknown },
      });
    });

    it('revokeAllForAdmin uses the given transaction client instead of the default one', async () => {
      const txUpdateMany = jest.fn().mockResolvedValue({ count: 2 });

      await service.revokeAllForAdmin(ADMIN_ID, {
        refreshToken: { updateMany: txUpdateMany },
      } as never);

      expect(txUpdateMany).toHaveBeenCalledWith({
        where: { adminId: ADMIN_ID, revokedAt: null },
        data: { revokedAt: expect.any(Date) as unknown },
      });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('revokeFamilyOfToken revokes the family when the token belongs to the admin', async () => {
      findUnique.mockResolvedValue(storedToken());

      await service.revokeFamilyOfToken('presented', ADMIN_ID);

      expect(findUnique).toHaveBeenCalledWith({
        where: { tokenHash: sha256('presented') },
      });
      expect(updateMany).toHaveBeenCalledWith(FAMILY_REVOKE);
    });

    it('revokeFamilyOfToken silently ignores unknown tokens and other admins', async () => {
      findUnique.mockResolvedValueOnce(null);
      await expect(
        service.revokeFamilyOfToken('nope', ADMIN_ID),
      ).resolves.toBeUndefined();

      findUnique.mockResolvedValueOnce(
        storedToken({ adminId: 'someone-else' }),
      );
      await expect(
        service.revokeFamilyOfToken('presented', ADMIN_ID),
      ).resolves.toBeUndefined();

      expect(updateMany).not.toHaveBeenCalled();
    });
  });
});
