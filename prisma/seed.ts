import 'dotenv/config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { SEED_CATEGORIES } from './seed-data';

async function seedCategories(prisma: PrismaClient): Promise<void> {
  for (const category of SEED_CATEGORIES) {
    await prisma.documentCategory.upsert({
      where: { code: category.code },
      update: { name: category.name, description: category.description },
      create: { ...category },
    });
  }
  console.log(`Seeded ${SEED_CATEGORIES.length} document categories`);
}

async function seedAdmin(prisma: PrismaClient): Promise<void> {
  const username = process.env.SEED_ADMIN_USERNAME;
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  const fullName = process.env.SEED_ADMIN_FULLNAME;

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

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
