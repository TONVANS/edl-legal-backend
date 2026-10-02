import 'dotenv/config';
import { Client } from 'pg';

/**
 * Verifies the target database has a UTF-8 encoding and a non-C/POSIX LC_CTYPE
 * (TOR 2.2: pg_trgm silently ignores Lao text under C/POSIX).
 * Usage: tsx scripts/check-db-locale.ts   (reads DATABASE_URL, or argv[2])
 */
async function main(): Promise<void> {
  const connectionString = process.argv[2] ?? process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is not set');
    process.exit(2);
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    const version = await client.query<{ version: string }>('SELECT version()');
    console.log(version.rows[0].version);

    const { rows } = await client.query<{
      datname: string;
      datcollate: string;
      datctype: string;
      encoding: string;
    }>(
      `SELECT datname, datcollate, datctype, pg_encoding_to_char(encoding) AS encoding
         FROM pg_database WHERE datname = current_database()`,
    );
    const row = rows[0];
    console.table(rows);

    const problems: string[] = [];
    if (row.encoding !== 'UTF8') {
      problems.push(`encoding is ${row.encoding}, expected UTF8`);
    }
    if (['C', 'POSIX'].includes(row.datctype)) {
      problems.push(`datctype is ${row.datctype}; C/POSIX is prohibited`);
    }
    if (problems.length > 0) {
      console.error(
        `Locale check FAILED for ${row.datname}: ${problems.join('; ')}`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(`Locale check OK for ${row.datname}`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(2);
});
