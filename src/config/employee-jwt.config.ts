import { createPublicKey } from 'crypto';
import type { SecretOrKeyProvider } from 'passport-jwt';

export type EmployeeJwtKeyMode = 'jwks' | 'public-key' | 'secret';

export type EmployeeJwtAlgorithm = 'RS256' | 'ES256' | 'HS256';

export interface EmployeeJwtKey {
  mode: EmployeeJwtKeyMode;
  algorithms: EmployeeJwtAlgorithm[];
  /** Set for `public-key` and `secret` modes. */
  secretOrKey?: string;
  /** Set for `jwks` mode. */
  secretOrKeyProvider?: SecretOrKeyProvider;
}

/** The subset of `ConfigService` this function needs (keeps it trivially testable). */
export interface ConfigReader {
  get<T = string>(key: string): T | undefined;
}

/**
 * Picks the key source used to verify EDL Core employee tokens. Exactly one
 * mode is selected, in this precedence:
 * `EDL_CORE_JWKS_URL` > `EDL_CORE_JWT_PUBLIC_KEY` > `EDL_CORE_JWT_SECRET`.
 * The algorithm list is bound to the mode so an asymmetric public key can
 * never be abused as an HMAC secret (algorithm confusion).
 */
export function resolveEmployeeJwtKey(config: ConfigReader): EmployeeJwtKey {
  const jwksUri = config.get('EDL_CORE_JWKS_URL');
  if (jwksUri) {
    // Loaded lazily: jwks-rsa pulls in the ESM-only `jose`, which Jest's CommonJS
    // runtime cannot require; only JWKS mode needs it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jwksRsa = require('jwks-rsa') as typeof import('jwks-rsa');
    return {
      mode: 'jwks',
      algorithms: ['RS256', 'ES256'],
      secretOrKeyProvider: jwksRsa.passportJwtSecret({
        jwksUri,
        cache: true,
        rateLimit: true,
        jwksRequestsPerMinute: 10,
      }),
    };
  }

  const publicKey = config.get('EDL_CORE_JWT_PUBLIC_KEY');
  if (publicKey) {
    const pem = publicKey.replace(/\\n/g, '\n');
    // Parse now so a malformed key fails application startup instead of
    // every employee request later.
    try {
      createPublicKey(pem);
    } catch (error) {
      throw new Error(
        `EDL_CORE_JWT_PUBLIC_KEY is not a valid PEM public key: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return {
      mode: 'public-key',
      algorithms: ['RS256', 'ES256'],
      secretOrKey: pem,
    };
  }

  const secret = config.get('EDL_CORE_JWT_SECRET');
  if (secret) {
    return { mode: 'secret', algorithms: ['HS256'], secretOrKey: secret };
  }

  throw new Error(
    'No employee JWT key source configured: set EDL_CORE_JWKS_URL, EDL_CORE_JWT_PUBLIC_KEY or EDL_CORE_JWT_SECRET',
  );
}
