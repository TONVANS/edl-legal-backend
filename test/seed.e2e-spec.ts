import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { seedAdmin } from '../prisma/seed';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const SEED_ENV = {
  SEED_ADMIN_USERNAME: ' Admin ',
  SEED_ADMIN_EMAIL: 'Admin@Example.COM',
  SEED_ADMIN_PASSWORD: 'Seed-Passw0rd-xyz',
  SEED_ADMIN_FULLNAME: 'System Administrator',
};

describe('Seed admin (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const login = (username: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.9.9.9')
      .send({ username, password: SEED_ENV.SEED_ADMIN_PASSWORD });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  it('stores username and email lower-cased, so login works in any case', async () => {
    await seedAdmin(prisma, SEED_ENV);

    const admins = await prisma.adminUser.findMany();
    expect(admins).toHaveLength(1);
    expect(admins[0]).toMatchObject({
      username: 'admin',
      email: 'admin@example.com',
      role: 'ADMIN',
    });
    await login('Admin').expect(200);
    await login('admin').expect(200);
  });

  it('is idempotent regardless of the configured case', async () => {
    await seedAdmin(prisma, SEED_ENV);
    await seedAdmin(prisma, { ...SEED_ENV, SEED_ADMIN_USERNAME: 'ADMIN' });

    expect(await prisma.adminUser.count()).toBe(1);
  });
});
