import { Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { RefreshTokenService } from './refresh-token.service';

jest.mock('argon2', () => {
  const actual = jest.requireActual<typeof import('argon2')>('argon2');
  return {
    ...actual,
    hash: jest.fn(actual.hash),
    verify: jest.fn(actual.verify),
  };
});

describe('AuthService dummy hash', () => {
  function build() {
    const prisma = {
      adminUser: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const config = {
      getOrThrow: jest.fn().mockReturnValue('15m'),
    } as unknown as ConfigService;
    const service = new AuthService(
      prisma as unknown as PrismaService,
      {} as JwtService,
      {} as RefreshTokenService,
      { log: jest.fn() } as unknown as AuditService,
      config,
    );
    return service;
  }

  it('is computed in onModuleInit, not on the first unknown-username login', async () => {
    const service = build();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const hash = jest.mocked(argon2.hash);
    const verify = jest.mocked(argon2.verify);
    hash.mockClear();
    verify.mockClear();

    await service.onModuleInit();
    expect(hash).toHaveBeenCalledTimes(1);

    await expect(
      service.login('nobody', 'pw', { ipAddress: '1.1.1.1' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(hash).toHaveBeenCalledTimes(1); // no lazy hashing on login
    expect(verify).toHaveBeenCalledTimes(1);
    const [verifiedHash] = verify.mock.calls[0];
    expect(verifiedHash).toMatch(/^\$argon2id\$/);
  });
});

describe('AuthService session expiry', () => {
  const HOUR_MS = 60 * 60 * 1000;
  const ADMIN = {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'root',
    fullName: 'Root Admin',
    email: 'root@example.com',
    role: 'ADMIN',
    isActive: true,
    passwordHash: '$argon2id$stub',
  };

  function build() {
    const signAsync = jest.fn().mockResolvedValue('signed-access-token');
    const refreshTokens = { issue: jest.fn(), rotate: jest.fn() };
    const config = {
      getOrThrow: jest.fn().mockReturnValue('8h'),
    } as unknown as ConfigService;
    const service = new AuthService(
      {
        adminUser: { findUnique: jest.fn().mockResolvedValue(ADMIN) },
      } as unknown as PrismaService,
      { signAsync } as unknown as JwtService,
      refreshTokens as unknown as RefreshTokenService,
      { log: jest.fn() } as unknown as AuditService,
      config,
    );
    return { service, signAsync, refreshTokens };
  }

  it('login issues an 8h access token and ends the session with the refresh family', async () => {
    const { service, signAsync, refreshTokens } = build();
    const sessionExpiresAt = new Date(Date.now() + 8 * HOUR_MS);
    refreshTokens.issue.mockResolvedValue({
      token: 'refresh',
      expiresAt: sessionExpiresAt,
      familyId: 'family',
    });
    jest.mocked(argon2.verify).mockResolvedValueOnce(true);

    const session = await service.login('root', 'pw', {});

    expect(session.sessionExpiresAt).toBe(sessionExpiresAt);
    expect(session.accessTokenExpiresIn).toBeGreaterThan(8 * 3600 - 5);
    expect(session.accessTokenExpiresIn).toBeLessThanOrEqual(8 * 3600);
    expect(signAsync).toHaveBeenCalledWith(
      expect.objectContaining({ sub: ADMIN.id, typ: 'admin' }),
      { expiresIn: session.accessTokenExpiresIn },
    );
  });

  it('refresh caps the access token at the time left in the session', async () => {
    const { service, signAsync, refreshTokens } = build();
    const sessionExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
    refreshTokens.rotate.mockResolvedValue({
      admin: ADMIN,
      token: 'refresh-2',
      expiresAt: sessionExpiresAt,
    });

    const session = await service.refresh('refresh', {});

    expect(session.sessionExpiresAt).toBe(sessionExpiresAt);
    expect(session.accessTokenExpiresIn).toBeGreaterThan(30 * 60 - 5);
    expect(session.accessTokenExpiresIn).toBeLessThanOrEqual(30 * 60);
    expect(signAsync).toHaveBeenCalledWith(expect.anything(), {
      expiresIn: session.accessTokenExpiresIn,
    });
  });
});
