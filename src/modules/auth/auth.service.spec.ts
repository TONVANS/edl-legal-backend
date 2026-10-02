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
