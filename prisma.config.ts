import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Not env('DATABASE_URL'): that throws when the variable is absent, which
    // would break `prisma generate` (postinstall/prebuild) on a clean checkout
    // or CI. Commands that really connect fail with a clear connection error.
    url: process.env.DATABASE_URL ?? '',
  },
});
