import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const SESSION_ROUTE = '/api/v1/mobile/auth/session';

describe('Mobile session auth (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let appKey: string;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    const config = app.get(ConfigService);
    appKey = config.getOrThrow<string>('MOBILE_APP_KEY');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  it('issues a Bearer token that works on mobile routes and is rejected on admin routes', async () => {
    const sessionRes = await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.1')
      .set('X-App-Key', appKey)
      .send({
        employeeId: 'EDL-0789',
        fullName: 'ສົມພອນ ແກ້ວມະນີ',
        department: 'ຝ່າຍບຸກຄະລາກອນ',
        branch: 'ສຳນັກງານໃຫຍ່',
        email: 'somphone@edl.com.la',
        phone: '02055551234',
      })
      .expect(200);

    const data = (
      sessionRes.body as {
        data: {
          accessToken: string;
          tokenType: string;
          expiresIn: number;
          expiresAt: string;
          employee: { id: string; employeeId: string; fullName: string };
        };
      }
    ).data;

    expect(data.tokenType).toBe('Bearer');
    expect(data.expiresIn).toBe(7 * 86400);
    expect(Date.parse(data.expiresAt)).toBeGreaterThan(Date.now());
    expect(data.employee).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      employeeId: 'EDL-0789',
      fullName: 'ສົມພອນ ແກ້ວມະນີ',
    });

    // Token works on mobile routes immediately
    await http()
      .get('/api/v1/mobile/documents')
      .set('Authorization', `Bearer ${data.accessToken}`)
      .expect(200);

    // Token is rejected on admin routes (token isolation)
    await http()
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${data.accessToken}`)
      .expect(401);
  });

  it('rejects missing or invalid X-App-Key with 401', async () => {
    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.2')
      .send({ employeeId: 'EDL-0001', fullName: 'Test User' })
      .expect(401);

    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.2')
      .set('X-App-Key', 'wrong-key-value')
      .send({ employeeId: 'EDL-0001', fullName: 'Test User' })
      .expect(401);

    expect(await prisma.employee.count()).toBe(0);
  });

  it('rejects invalid payloads (whitespace employeeId, blank fullName, extra fields) with 400', async () => {
    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.3')
      .set('X-App-Key', appKey)
      .send({ employeeId: ' EDL-0001', fullName: 'Test User' })
      .expect(400);

    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.3')
      .set('X-App-Key', appKey)
      .send({ employeeId: 'EDL-0001', fullName: '   ' })
      .expect(400);

    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.3')
      .set('X-App-Key', appKey)
      .send({
        employeeId: 'EDL-0001',
        fullName: 'Test User',
        unknownField: 'nope',
      })
      .expect(400);
  });

  it('rejects an inactive employee with 401', async () => {
    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.4')
      .set('X-App-Key', appKey)
      .send({ employeeId: 'EDL-0002', fullName: 'Active First' })
      .expect(200);

    await prisma.employee.update({
      where: { employeeId: 'EDL-0002' },
      data: { isActive: false },
    });

    await http()
      .post(SESSION_ROUTE)
      .set('X-Forwarded-For', '10.88.0.4')
      .set('X-App-Key', appKey)
      .send({ employeeId: 'EDL-0002', fullName: 'Active First' })
      .expect(401);
  });
});
