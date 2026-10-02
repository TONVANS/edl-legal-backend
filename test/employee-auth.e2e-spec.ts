import { Controller, Get, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import { CurrentUser } from '../src/common/decorators/current-user.decorator';
import { EmployeeJwtGuard } from '../src/common/guards/employee-jwt.guard';
import { AdminRole } from '../src/generated/prisma/client';
import { AuthenticatedEmployee } from '../src/modules/auth/strategies/employee-jwt.strategy';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

/** Test-only route (not part of production code). */
@Controller('api/v1/test-only')
class TestOnlyController {
  @Get('employee')
  @UseGuards(EmployeeJwtGuard)
  employee(@CurrentUser() employee: AuthenticatedEmployee) {
    return employee;
  }
}

const ROUTE = '/api/v1/test-only/employee';
const ADMIN_PASSWORD = 'Str0ng!Passw0rd';

describe('Employee auth (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let secret: string;
  let issuer: string;
  let audience: string;

  const http = () => request(app.getHttpServer());

  const signToken = (
    claims: Record<string, unknown> = {},
    options: {
      secret?: string;
      issuer?: string;
      audience?: string;
      expiresIn?: number;
    } = {},
  ) =>
    new JwtService().sign(
      {
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        department: 'HR',
        branch: 'HQ',
        ...claims,
      },
      {
        secret: options.secret ?? secret,
        algorithm: 'HS256',
        issuer: options.issuer ?? issuer,
        audience: options.audience ?? audience,
        expiresIn: options.expiresIn ?? 60,
      },
    );

  const call = (token: string) =>
    http().get(ROUTE).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp({
      controllers: [TestOnlyController],
    }));
    const config = app.get(ConfigService);
    secret = config.getOrThrow<string>('EDL_CORE_JWT_SECRET');
    issuer = config.getOrThrow<string>('EDL_CORE_JWT_ISSUER');
    audience = config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms';
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  it('accepts a valid employee token and JIT-creates the employee row', async () => {
    const res = await call(signToken()).expect(200);

    const body = (res.body as { data: AuthenticatedEmployee }).data;
    expect(body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      employeeId: 'EDL-0001',
      fullName: 'Test Employee',
    });
    const rows = await prisma.employee.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: body.id,
      employeeId: 'EDL-0001',
      department: 'HR',
      branch: 'HQ',
      isActive: true,
    });
  });

  it('maps the same employee to the same id on later calls (no duplicate row)', async () => {
    const first = await call(signToken()).expect(200);
    const second = await call(signToken()).expect(200);

    const id = (first.body as { data: { id: string } }).data.id;
    expect((second.body as { data: { id: string } }).data.id).toBe(id);
    expect(await prisma.employee.count()).toBe(1);
  });

  it('updates the stored profile when the claims changed', async () => {
    await call(signToken()).expect(200);

    await call(
      signToken({
        department: 'Legal',
        fullName: 'Renamed Employee',
        email: 'e@edl.example',
      }),
    ).expect(200);

    const rows = await prisma.employee.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      department: 'Legal',
      branch: 'HQ',
      fullName: 'Renamed Employee',
      email: 'e@edl.example',
    });
  });

  it('truncates over-long optional claims to the column size', async () => {
    await call(signToken({ department: 'd'.repeat(300) })).expect(200);

    const row = await prisma.employee.findFirstOrThrow();
    expect(row.department).toBe('d'.repeat(100));
  });

  it('rejects a request without a token', async () => {
    await http().get(ROUTE).expect(401);
  });

  it('rejects a token without fullName', async () => {
    await call(signToken({ fullName: undefined })).expect(401);
    expect(await prisma.employee.count()).toBe(0);
  });

  it('rejects a token without employeeId', async () => {
    await call(signToken({ employeeId: undefined })).expect(401);
  });

  it('rejects an employeeId with surrounding whitespace instead of trimming it', async () => {
    await call(signToken({ employeeId: ' EDL-0001' })).expect(401);
    await call(signToken({ employeeId: 'EDL-0001\n' })).expect(401);
    expect(await prisma.employee.count()).toBe(0);
  });

  it('rejects an over-long employeeId', async () => {
    await call(signToken({ employeeId: 'E'.repeat(51) })).expect(401);
    expect(await prisma.employee.count()).toBe(0);
  });

  it('rejects a token with the wrong issuer', async () => {
    await call(signToken({}, { issuer: 'someone-else' })).expect(401);
  });

  it('rejects a token with the wrong audience', async () => {
    await call(signToken({}, { audience: 'not-edms' })).expect(401);
  });

  it('rejects an expired token', async () => {
    const expired = new JwtService().sign(
      {
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      { secret, algorithm: 'HS256', issuer, audience },
    );

    await call(expired).expect(401);
  });

  it('rejects a token signed with the wrong secret', async () => {
    await call(signToken({}, { secret: 'w'.repeat(48) })).expect(401);
  });

  it('rejects a token that claims to be an admin token (typ=admin)', async () => {
    await call(signToken({ typ: 'admin' })).expect(401);
  });

  it('does not read the employee token from a cookie', async () => {
    await http()
      .get(ROUTE)
      .set('Cookie', `edms_access=${signToken()}`)
      .expect(401);
  });

  it('rejects an inactive employee', async () => {
    await call(signToken()).expect(200);
    await prisma.employee.updateMany({ data: { isActive: false } });

    await call(signToken()).expect(401);
  });

  it('creates exactly one row for two concurrent first requests', async () => {
    const claims = { employeeId: 'EDL-RACE', fullName: 'Racer' };

    const results = await Promise.all([
      call(signToken(claims)),
      call(signToken(claims)),
    ]);

    expect(results.map((res) => res.status)).toEqual([200, 200]);
    const ids = results.map(
      (res) => (res.body as { data: { id: string } }).data.id,
    );
    expect(ids[0]).toBe(ids[1]);
    expect(
      await prisma.employee.count({ where: { employeeId: 'EDL-RACE' } }),
    ).toBe(1);
  });

  describe('token isolation', () => {
    it('rejects an admin access token on the employee route', async () => {
      const passwordHash = await argon2.hash(ADMIN_PASSWORD, {
        type: argon2.argon2id,
      });
      await prisma.adminUser.create({
        data: {
          username: 'root',
          email: 'root@example.com',
          fullName: 'Root Admin',
          role: AdminRole.ADMIN,
          passwordHash,
        },
      });
      const login = await http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '10.99.0.1')
        .send({ username: 'root', password: ADMIN_PASSWORD })
        .expect(200);
      const adminToken = (login.body as { data: { accessToken: string } }).data
        .accessToken;

      await call(adminToken).expect(401);
      expect(await prisma.employee.count()).toBe(0);
    });

    it('rejects an employee token on the admin /auth/me route', async () => {
      await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${signToken()}`)
        .expect(401);
    });
  });
});
