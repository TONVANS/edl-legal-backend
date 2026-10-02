import 'dotenv/config';
import { createHmac } from 'crypto';
import { parseDurationSeconds } from '../src/common/utils/duration';

/**
 * Mints an HS256 employee token (like EDL Core would) for local development.
 * Prints the token only.
 *
 * Usage:
 *   pnpm dev:employee-token [--employeeId=EDL-0001] [--fullName="Test Employee"]
 *     [--department=HR] [--branch=HQ] [--email=..] [--phone=..] [--expiresIn=12h]
 *
 * Reads EDL_CORE_JWT_SECRET, EDL_CORE_JWT_ISSUER and EDL_CORE_JWT_AUDIENCE
 * (default `edms`) from the environment / .env. Refuses to run in production.
 */
function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const match = /^--([A-Za-z]+)(?:=(.*))?$/.exec(argv[i]);
    if (!match) {
      throw new Error(`Unexpected argument "${argv[i]}"`);
    }
    const name = match[1];
    const value = match[2] ?? argv[++i];
    if (value === undefined) {
      throw new Error(`Missing value for --${name}`);
    }
    args[name] = value;
  }
  return args;
}

const base64url = (input: Buffer | string): string =>
  Buffer.from(input).toString('base64url');

function main(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'dev-employee-token refuses to run when NODE_ENV=production',
    );
  }
  const secret = process.env.EDL_CORE_JWT_SECRET;
  if (!secret) {
    throw new Error('EDL_CORE_JWT_SECRET is not set');
  }
  const issuer = process.env.EDL_CORE_JWT_ISSUER;
  if (!issuer) {
    throw new Error('EDL_CORE_JWT_ISSUER is not set');
  }

  const args = parseArgs(process.argv.slice(2));
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    employeeId: args.employeeId ?? 'EDL-0001',
    fullName: args.fullName ?? 'Test Employee',
    department: args.department ?? 'HR',
    branch: args.branch ?? 'HQ',
    ...(args.email ? { email: args.email } : {}),
    ...(args.phone ? { phone: args.phone } : {}),
    iss: issuer,
    aud: process.env.EDL_CORE_JWT_AUDIENCE ?? 'edms',
    iat: now,
    exp: now + parseDurationSeconds(args.expiresIn ?? '12h'),
  };

  const signingInput = `${base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64url(JSON.stringify(payload))}`;
  const signature = createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');
  console.log(`${signingInput}.${signature}`);
}

try {
  main();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
