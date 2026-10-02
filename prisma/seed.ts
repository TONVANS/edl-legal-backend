import 'dotenv/config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { SEED_CATEGORIES } from './seed-data';

async function seedCategories(prisma: PrismaClient): Promise<void> {
  for (const category of SEED_CATEGORIES) {
    await prisma.documentCategory.upsert({
      where: { code: category.code },
      update: {},
      create: { ...category },
    });
  }
  console.log(`Seeded ${SEED_CATEGORIES.length} document categories`);
}

/** Exported for the e2e test; `env` defaults to the process environment. */
export async function seedAdmin(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  // Stored lower-cased, like users created through the API: login and the
  // admin-users service look usernames up lower-cased.
  const username = env.SEED_ADMIN_USERNAME?.trim().toLowerCase();
  const email = env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.SEED_ADMIN_PASSWORD;
  const fullName = env.SEED_ADMIN_FULLNAME;

  if (!username || !email || !password || !fullName) {
    console.log(
      'SEED_ADMIN_* variables are not all set: skipping first admin creation',
    );
    return;
  }

  const existing = await prisma.adminUser.findUnique({ where: { username } });
  if (existing) {
    console.log(`Admin "${username}" already exists: leaving it unchanged`);
    return;
  }

  await prisma.adminUser.create({
    data: {
      username,
      email,
      fullName,
      role: 'ADMIN',
      passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
    },
  });
  console.log(`Created admin "${username}"`);
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    await seedCategories(prisma);
    await seedAdmin(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
