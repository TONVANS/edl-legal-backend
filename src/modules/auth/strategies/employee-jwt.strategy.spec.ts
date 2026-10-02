import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHmac, generateKeyPairSync } from 'crypto';
import type { Employee } from '../../../generated/prisma/client';
import { EmployeesService } from '../../employees/employees.service';
import {
  AuthenticatedEmployee,
  EmployeeJwtStrategy,
} from './employee-jwt.strategy';

// Keep the ESM-only `jose` (pulled in by jwks-rsa) out of Jest's CommonJS runtime.
jest.mock('jwks-rsa', () => ({ passportJwtSecret: jest.fn() }));

const ISSUER = 'edl-core-test';
const AUDIENCE = 'edms';

type Outcome =
  { ok: true; user: AuthenticatedEmployee } | { ok: false; info: unknown };

function buildStrategy(env: Record<string, string>) {
  const resolveFromClaims = jest.fn((claims: { employeeId: string }) =>
    Promise.resolve({
      id: '11111111-1111-4111-8111-111111111111',
      employeeId: claims.employeeId,
      fullName: 'Test Employee',
      isActive: true,
    } as Employee),
  );
  const config = {
    get: (key: string) => env[key],
    getOrThrow: (key: string) => {
      if (env[key] === undefined) {
        throw new Error(`missing ${key}`);
      }
      return env[key];
    },
  } as unknown as ConfigService;
  const strategy = new EmployeeJwtStrategy(config, {
    resolveFromClaims,
  } as unknown as EmployeesService);
  return { strategy, resolveFromClaims };
}

/** Drives passport-jwt's `authenticate` directly with a bearer token. */
function authenticate(
  strategy: EmployeeJwtStrategy,
  token: string,
): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const instance = Object.create(strategy) as Record<string, unknown> & {
      authenticate(req: object): void;
    };
    instance.success = (user: AuthenticatedEmployee) =>
      resolve({ ok: true, user });
    instance.fail = (info: unknown) => resolve({ ok: false, info });
    instance.error = (error: unknown) => reject(new Error(String(error)));
    instance.authenticate({ headers: { authorization: `Bearer ${token}` } });
  });
}

const claims = {
  employeeId: 'EDL-0001',
  fullName: 'Test Employee',
  iss: ISSUER,
  aud: AUDIENCE,
};

const base64url = (input: string) => Buffer.from(input).toString('base64url');

/** Signs HS256 by hand so any string (even a PEM) can be the HMAC secret. */
function signHs256(payload: object, secret: string): string {
  const input = `${base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64url(
    JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 60 }),
  )}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

describe('EmployeeJwtStrategy (public-key mode)', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicPem = (
    rsa.publicKey.export({ type: 'spki', format: 'pem' }) as string
  ).trim();
  const privatePem = rsa.privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  }) as string;

  const env = {
    EDL_CORE_JWT_ISSUER: ISSUER,
    EDL_CORE_JWT_AUDIENCE: AUDIENCE,
    // exactly as it would be written in a .env file
    EDL_CORE_JWT_PUBLIC_KEY: publicPem.replace(/\n/g, '\\n'),
  };

  const sign = (payload: object = claims) =>
    new JwtService().sign(payload, {
      privateKey: privatePem,
      algorithm: 'RS256',
      expiresIn: 60,
    });

  it('accepts an RS256 token signed by the configured key pair', async () => {
    const { strategy, resolveFromClaims } = buildStrategy(env);

    const outcome = await authenticate(strategy, sign());

    expect(outcome).toEqual({
      ok: true,
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
      },
    });
    expect(resolveFromClaims).toHaveBeenCalledTimes(1);
  });

  it('accepts an ES256 token when the configured key is an EC public key', async () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const { strategy } = buildStrategy({
      ...env,
      EDL_CORE_JWT_PUBLIC_KEY: (
        ec.publicKey.export({ type: 'spki', format: 'pem' }) as string
      )
        .trim()
        .replace(/\n/g, '\\n'),
    });
    const token = new JwtService().sign(claims, {
      privateKey: ec.privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }) as string,
      algorithm: 'ES256',
      expiresIn: 60,
    });

    expect((await authenticate(strategy, token)).ok).toBe(true);
  });

  it('rejects an HS256 token signed with the public key text (algorithm confusion)', async () => {
    const { strategy, resolveFromClaims } = buildStrategy(env);

    const outcome = await authenticate(strategy, signHs256(claims, publicPem));

    expect(outcome.ok).toBe(false);
    expect(resolveFromClaims).not.toHaveBeenCalled();
  });

  it('rejects an RS256 token signed by a different key pair', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const { strategy } = buildStrategy(env);
    const token = new JwtService().sign(claims, {
      privateKey: other.privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }) as string,
      algorithm: 'RS256',
      expiresIn: 60,
    });

    expect((await authenticate(strategy, token)).ok).toBe(false);
  });
});

describe('EmployeeJwtStrategy (secret mode)', () => {
  const secret = 'x'.repeat(48);
  const env = {
    EDL_CORE_JWT_ISSUER: ISSUER,
    EDL_CORE_JWT_SECRET: secret,
  };

  it('defaults the audience to edms and accepts an HS256 token', async () => {
    const { strategy } = buildStrategy(env);

    expect((await authenticate(strategy, signHs256(claims, secret))).ok).toBe(
      true,
    );
  });

  it.each([' EDL-0001', 'EDL-0001 ', '\tEDL-0001\n', '   '])(
    'rejects an employeeId claim with surrounding whitespace (%j) without resolving it',
    async (employeeId) => {
      const { strategy, resolveFromClaims } = buildStrategy(env);

      await expect(
        authenticate(strategy, signHs256({ ...claims, employeeId }, secret)),
      ).rejects.toThrow(/Unauthorized|Invalid employee claims/);
      expect(resolveFromClaims).not.toHaveBeenCalled();
    },
  );

  it('still trims the fullName claim', async () => {
    const { strategy, resolveFromClaims } = buildStrategy(env);

    const outcome = await authenticate(
      strategy,
      signHs256({ ...claims, fullName: '  Test Employee \n' }, secret),
    );

    expect(outcome.ok).toBe(true);
    expect(resolveFromClaims).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
      }),
    );
  });

  it('rejects an RS256 token even though the secret mode is configured', async () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const { strategy } = buildStrategy(env);
    const token = new JwtService().sign(claims, {
      privateKey: rsa.privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }) as string,
      algorithm: 'RS256',
      expiresIn: 60,
    });

    expect((await authenticate(strategy, token)).ok).toBe(false);
  });
});
