import request from 'supertest';
import { App } from 'supertest/types';
import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

describe('Database (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health reports the database as up', async () => {
    const res = await request(app.getHttpServer() as App)
      .get('/api/v1/health')
      .expect(200);
    expect(res.body).toEqual({
      success: true,
      data: { status: 'ok', db: 'up' },
    });
  });

  it('has the pg_trgm extension', async () => {
    const rows = await prisma.$queryRaw<{ extname: string }[]>`
      SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'`;
    expect(rows).toHaveLength(1);
  });

  it('has the three trigram GIN indexes', async () => {
    const rows = await prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
       WHERE tablename = 'documents' AND indexname LIKE '%\_trgm\_idx'
       ORDER BY indexname`;
    expect(rows.map((r) => r.indexname)).toEqual([
      'documents_number_trgm_idx',
      'documents_summary_trgm_idx',
      'documents_title_trgm_idx',
    ]);
  });

  it('indexes Lao text with pg_trgm (UTF-8 locale is not C/POSIX)', async () => {
    const rows = await prisma.$queryRaw<{ trigrams: string[] }[]>`
      SELECT show_trgm('ລະບຽບການ') AS trigrams`;
    // Under a C/POSIX ctype every Lao character is a non-word character and
    // the trigram set collapses to empty.
    expect(rows[0].trigrams.length).toBeGreaterThan(2);
  });

  it('rejects a document_logs row with neither employee_id nor admin_id', async () => {
    await expect(
      prisma.documentLog.create({ data: { action: 'VIEW' } }),
    ).rejects.toThrow(/document_logs_single_actor_chk|check constraint/i);
  });

  it('rejects a document_logs row with both employee_id and admin_id', async () => {
    const admin = await prisma.adminUser.create({
      data: {
        username: 'tester',
        email: 'tester@example.com',
        passwordHash: 'x',
        fullName: 'Tester',
      },
    });
    const employee = await prisma.employee.create({
      data: { employeeId: 'E001', fullName: 'Employee One' },
    });
    await expect(
      prisma.documentLog.create({
        data: {
          action: 'VIEW',
          adminId: admin.id,
          employeeId: employee.id,
        },
      }),
    ).rejects.toThrow(/document_logs_single_actor_chk|check constraint/i);
  });

  it('accepts a document_logs row with exactly one actor', async () => {
    const admin = await prisma.adminUser.create({
      data: {
        username: 'tester',
        email: 'tester@example.com',
        passwordHash: 'x',
        fullName: 'Tester',
      },
    });
    const log = await prisma.documentLog.create({
      data: { action: 'LOGIN', adminId: admin.id },
    });
    expect(typeof log.id).toBe('bigint');
  });

  it('round-trips Lao text unchanged', async () => {
    const name = 'ລະບຽບການ';
    const created = await prisma.documentCategory.create({
      data: { code: 'LAO_TEST', name },
    });
    const found = await prisma.documentCategory.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(found.name).toBe(name);
  });

  it('restores the six seed categories after a reset', async () => {
    const codes = (await prisma.documentCategory.findMany()).map((c) => c.code);
    expect(codes.sort()).toEqual([
      'DECISION',
      'GUIDELINE',
      'INTERNAL_RULE',
      'NOTICE',
      'OTHER',
      'REGULATION',
    ]);
  });
});
