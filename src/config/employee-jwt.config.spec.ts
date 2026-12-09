import { generateKeyPairSync } from 'crypto';
import { resolveEmployeeJwtKey } from './employee-jwt.config';
import { validationSchema } from './validation.schema';

// jwks-rsa depends on an ESM-only package that Jest cannot load; the real
// client is exercised by the production app, here we only verify the wiring.
const passportJwtSecret = jest.fn((options: object) => {
  void options;
  return jest.fn();
});
jest.mock('jwks-rsa', () => ({
  passportJwtSecret: (options: object) => passportJwtSecret(options),
}));

const configOf = (values: Record<string, string | undefined>) => ({
  get: <T = string>(key: string): T | undefined => values[key] as T | undefined,
});

const SECRET = 's'.repeat(40);
const PEM = (
  generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
    type: 'spki',
    format: 'pem',
  }) as string
).trim();

describe('resolveEmployeeJwtKey', () => {
  it('prefers the JWKS url over everything else', () => {
    const key = resolveEmployeeJwtKey(
      configOf({
        EDL_CORE_JWKS_URL: 'https://core.example.com/.well-known/jwks.json',
        EDL_CORE_JWT_PUBLIC_KEY: PEM,
        EDL_CORE_JWT_SECRET: SECRET,
      }),
    );
    expect(key.mode).toBe('jwks');
    expect(key.algorithms).toEqual(['RS256', 'ES256']);
    expect(typeof key.secretOrKeyProvider).toBe('function');
    expect(key.secretOrKey).toBeUndefined();
    expect(passportJwtSecret).toHaveBeenCalledWith({
      jwksUri: 'https://core.example.com/.well-known/jwks.json',
      cache: true,
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
  });

  it('prefers the public key over the shared secret', () => {
    const key = resolveEmployeeJwtKey(
      configOf({
        EDL_CORE_JWT_PUBLIC_KEY: PEM,
        EDL_CORE_JWT_SECRET: SECRET,
      }),
    );
    expect(key.mode).toBe('public-key');
    expect(key.algorithms).toEqual(['RS256', 'ES256']);
    expect(key.secretOrKey).toBe(PEM);
    expect(key.secretOrKeyProvider).toBeUndefined();
  });

  it('turns escaped newlines in the PEM into real newlines', () => {
    const key = resolveEmployeeJwtKey(
      configOf({ EDL_CORE_JWT_PUBLIC_KEY: PEM.replace(/\n/g, '\\n') }),
    );
    expect(key.secretOrKey).toBe(PEM);
  });

  it('falls back to the HS256 secret', () => {
    const key = resolveEmployeeJwtKey(
      configOf({ EDL_CORE_JWT_SECRET: SECRET }),
    );
    expect(key.mode).toBe('secret');
    expect(key.algorithms).toEqual(['HS256']);
    expect(key.secretOrKey).toBe(SECRET);
  });

  it('throws when no key source is configured', () => {
    expect(() => resolveEmployeeJwtKey(configOf({}))).toThrow(
      /EDL_CORE_JWKS_URL/,
    );
  });

  it.each([
    ['garbage text', 'not-a-pem'],
    [
      'a PEM with a corrupt body',
      '-----BEGIN PUBLIC KEY-----\nAAAA\nBBBB\n-----END PUBLIC KEY-----',
    ],
  ])('fails at resolution time for %s in public-key mode', (_label, pem) => {
    expect(() =>
      resolveEmployeeJwtKey(configOf({ EDL_CORE_JWT_PUBLIC_KEY: pem })),
    ).toThrow(/EDL_CORE_JWT_PUBLIC_KEY is not a valid PEM public key/);
  });

  it('handles a real PEM exported with escaped newlines', () => {
    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = (
      publicKey.export({ type: 'spki', format: 'pem' }) as string
    ).trim();
    const key = resolveEmployeeJwtKey(
      configOf({ EDL_CORE_JWT_PUBLIC_KEY: pem.replace(/\n/g, '\\n') }),
    );
    expect(key.secretOrKey).toBe(pem);
  });
});

describe('validationSchema (employee jwt)', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db?schema=public',
    JWT_ADMIN_SECRET: 'a'.repeat(40),
    EDL_CORE_JWT_ISSUER: 'edl-core-dev',
    STORAGE_LOCAL_ROOT: '/srv/edl-uploads',
  };

  it('requires at least one key source', () => {
    const { error } = validationSchema.validate(base);
    expect(error).toBeDefined();
  });

  it('accepts a secret and defaults the audience to edms', () => {
    const { error, value } = validationSchema.validate({
      ...base,
      EDL_CORE_JWT_SECRET: SECRET,
    }) as { error?: Error; value: Record<string, unknown> };
    expect(error).toBeUndefined();
    expect(value.EDL_CORE_JWT_AUDIENCE).toBe('edms');
  });

  it('rejects a secret shorter than 32 characters', () => {
    const { error } = validationSchema.validate({
      ...base,
      EDL_CORE_JWT_SECRET: 'short',
    });
    expect(error).toBeDefined();
  });

  it('requires the issuer', () => {
    const { error } = validationSchema.validate({
      DATABASE_URL: base.DATABASE_URL,
      JWT_ADMIN_SECRET: base.JWT_ADMIN_SECRET,
      STORAGE_LOCAL_ROOT: base.STORAGE_LOCAL_ROOT,
      EDL_CORE_JWT_SECRET: SECRET,
    });
    expect(error).toBeDefined();
  });

  it('rejects an EDL Core secret equal to the admin secret', () => {
    const { error } = validationSchema.validate({
      ...base,
      EDL_CORE_JWT_SECRET: base.JWT_ADMIN_SECRET,
    });
    expect(error).toBeDefined();
  });

  it('rejects empty secrets (the .env.example placeholders)', () => {
    expect(
      validationSchema.validate({
        ...base,
        JWT_ADMIN_SECRET: '',
        EDL_CORE_JWT_SECRET: SECRET,
      }).error,
    ).toBeDefined();
  });

  it('accepts a JWKS url alone', () => {
    const { error } = validationSchema.validate({
      ...base,
      EDL_CORE_JWKS_URL: 'https://core.example.com/.well-known/jwks.json',
    });
    expect(error).toBeUndefined();
  });

  it('accepts MOBILE_APP_KEY with EDL_CORE_JWT_SECRET and defaults MOBILE_JWT_TTL to 7d', () => {
    const { error, value } = validationSchema.validate({
      ...base,
      EDL_CORE_JWT_SECRET: SECRET,
      MOBILE_APP_KEY: 'm'.repeat(40),
    }) as { error?: Error; value: Record<string, unknown> };
    expect(error).toBeUndefined();
    expect(value.MOBILE_JWT_TTL).toBe('7d');
  });

  it('rejects MOBILE_APP_KEY shorter than 32 characters', () => {
    const { error } = validationSchema.validate({
      ...base,
      EDL_CORE_JWT_SECRET: SECRET,
      MOBILE_APP_KEY: 'short',
    });
    expect(error).toBeDefined();
  });

  it('rejects MOBILE_APP_KEY equal to JWT_ADMIN_SECRET or EDL_CORE_JWT_SECRET', () => {
    expect(
      validationSchema.validate({
        ...base,
        EDL_CORE_JWT_SECRET: SECRET,
        MOBILE_APP_KEY: base.JWT_ADMIN_SECRET,
      }).error,
    ).toBeDefined();
    expect(
      validationSchema.validate({
        ...base,
        EDL_CORE_JWT_SECRET: SECRET,
        MOBILE_APP_KEY: SECRET,
      }).error,
    ).toBeDefined();
  });

  it('rejects MOBILE_APP_KEY when JWKS or public key mode is active', () => {
    expect(
      validationSchema.validate({
        ...base,
        EDL_CORE_JWKS_URL: 'https://core.example.com/.well-known/jwks.json',
        MOBILE_APP_KEY: 'm'.repeat(40),
      }).error,
    ).toBeDefined();
    expect(
      validationSchema.validate({
        ...base,
        EDL_CORE_JWT_PUBLIC_KEY: PEM,
        EDL_CORE_JWT_SECRET: SECRET,
        MOBILE_APP_KEY: 'm'.repeat(40),
      }).error,
    ).toBeDefined();
  });
});
