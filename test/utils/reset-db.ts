import { SEED_CATEGORIES } from '../../prisma/seed-data';
import { PrismaService } from '../../src/modules/prisma/prisma.service';

const auditFlushers = new WeakMap<PrismaService, () => Promise<void>>();

export function registerAuditFlush(
  prisma: PrismaService,
  flush: () => Promise<void>,
): void {
  auditFlushers.set(prisma, flush);
}

/**
 * Empties every application table (never `_prisma_migrations`), restarts
 * identity sequences and re-inserts the seed categories.
 */
export async function resetDb(prisma: PrismaService): Promise<void> {
  assertTestDatabase();
  await auditFlushers.get(prisma)?.();
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE
       "bookmarks",
       "document_logs",
       "notification_logs",
       "refresh_tokens",
       "documents",
       "document_types",
       "document_categories",
       "employees",
       "admin_users"
     RESTART IDENTITY CASCADE`,
  );
  await prisma.documentCategory.createMany({
    data: SEED_CATEGORIES.map((category) => ({ ...category })),
  });
}

/** Safety net: never truncate anything but a database named `*_test`. */
function assertTestDatabase(): void {
  const url = process.env.DATABASE_URL ?? '';
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `resetDb refused to run against "${dbName}": database name must end with _test`,
    );
  }
}
