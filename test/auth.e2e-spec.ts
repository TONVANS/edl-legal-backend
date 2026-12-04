import { Controller, Get, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import { Roles } from '../src/common/decorators/roles.decorator';
import { AdminJwtGuard } from '../src/common/guards/admin-jwt.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { AdminRole } from '../src/generated/prisma/client';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

/** Test-only routes (not part of production code). */
@Controller('api/v1/test-only')
class TestOnlyController {
  @Get('admin-only')
  @UseGuards(AdminJwtGuard, RolesGuard)
  @Roles(AdminRole.ADMIN)
  adminOnly() {
    return { ok: true };
  }

  @Get('any-admin')
  @UseGuards(AdminJwtGuard, RolesGuard)
  anyAdmin() {
    return { ok: true };
  }
}

const PASSWORD = 'Str0ng!Passw0rd';

interface AuthData {
  accessToken: string;
  accessTokenExpiresIn: number;
  sessionExpiresAt: string;
  refreshToken: string;
  user: Record<string, unknown>;
}

describe('Auth (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let config: ConfigService;
  let adminId: string;
  let officerId: string;
  let ipCounter = 0;

  const http = () => request(app.getHttpServer());

  /** Every call gets its own client ip so the login throttle never leaks between tests. */
  const nextIp = () =>
    `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

  const login = (username: string, password = PASSWORD, ip = nextIp()) =>
    http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ username, password });

  async function loginOk(username: string): Promise<AuthData> {
    const res = await login(username).expect(200);
    return (res.body as { data: AuthData }).data;
  }

  /** Audit writes are fire-and-forget, so poll briefly for the row. */
  async function findAudit(action: string, where: object = {}) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const rows = await prisma.documentLog.findMany({
        where: { action, ...where },
      });
      if (rows.length > 0) {
        return rows;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return [];
  }

  const signToken = (
    payload: Record<string, unknown>,
    options: { secret?: string; audience?: string } = {},
  ) =>
    new JwtService().sign(payload, {
      secret: options.secret ?? config.getOrThrow<string>('JWT_ADMIN_SECRET'),
      algorithm: 'HS256',
      issuer: config.getOrThrow<string>('JWT_ADMIN_ISSUER'),
      audience: options.audience ?? 'edms-admin',
      expiresIn: 60,
    });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp({
      controllers: [TestOnlyController],
    }));
    config = app.get(ConfigService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    const admin = await prisma.adminUser.create({
      data: {
        username: 'root',
        email: 'root@example.com',
        fullName: 'Root Admin',
        role: AdminRole.ADMIN,
        passwordHash,
      },
    });
    const officer = await prisma.adminUser.create({
      data: {
        username: 'officer',
        email: 'officer@example.com',
        fullName: 'Hr Officer',
        role: AdminRole.OFFICER,
        passwordHash,
      },
    });
    await prisma.adminUser.create({
      data: {
        username: 'sleeper',
        email: 'sleeper@example.com',
        fullName: 'Inactive User',
        role: AdminRole.OFFICER,
        isActive: false,
        passwordHash,
      },
    });
    adminId = admin.id;
    officerId = officer.id;
  });

  describe('POST /api/v1/auth/login', () => {
    it('logs in, returns tokens without the password hash and sets hardened cookies', async () => {
      const res = await login('root').expect(200);

      const body = res.body as { success: boolean; data: AuthData };
      expect(body.success).toBe(true);
      expect(typeof body.data.accessToken).toBe('string');
      // Both capped by the 8h session; a few seconds may pass before signing.
      expect(body.data.accessTokenExpiresIn).toBeGreaterThan(8 * 60 * 60 - 60);
      expect(body.data.accessTokenExpiresIn).toBeLessThanOrEqual(8 * 60 * 60);
      const sessionLeft =
        new Date(body.data.sessionExpiresAt).getTime() - Date.now();
      expect(sessionLeft).toBeGreaterThan((8 * 60 * 60 - 60) * 1000);
      expect(sessionLeft).toBeLessThanOrEqual(8 * 60 * 60 * 1000);
      expect(typeof body.data.refreshToken).toBe('string');
      expect(body.data.user).toEqual({
        id: adminId,
        username: 'root',
        fullName: 'Root Admin',
        email: 'root@example.com',
        role: 'ADMIN',
      });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);

      const cookies = res.headers['set-cookie'] as unknown as string[];
      const access = cookies.find((c) => c.startsWith('edms_access='));
      const refresh = cookies.find((c) => c.startsWith('edms_refresh='));
      expect(access).toBeDefined();
      expect(refresh).toBeDefined();
      for (const cookie of [access!, refresh!]) {
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Strict');
      }
      expect(access).toContain('Path=/;');
      expect(access).toContain(`Max-Age=${body.data.accessTokenExpiresIn}`);
      expect(refresh).toContain('Path=/api/v1/auth');
      const maxAge = Number(/Max-Age=(\d+)/.exec(refresh!)?.[1]);
      expect(maxAge).toBeGreaterThan(8 * 60 * 60 - 60);
      expect(maxAge).toBeLessThanOrEqual(8 * 60 * 60);

      const stored = await prisma.refreshToken.findMany();
      expect(stored).toHaveLength(1);
      expect(stored[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored[0].tokenHash).not.toBe(body.data.refreshToken);
      expect(await findAudit('LOGIN', { adminId })).toHaveLength(1);
    });

    it('looks the username up case-insensitively and ignores surrounding whitespace', async () => {
      for (const username of ['ROOT', 'Root', '  root  ']) {
        const res = await login(username).expect(200);
        expect((res.body as { data: AuthData }).data.user.username).toBe(
          'root',
        );
      }
      // Unknown names (in any case) still produce no audit row.
      await login('NoBody').expect(401);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        await prisma.documentLog.count({ where: { action: 'LOGIN_FAILED' } }),
      ).toBe(0);
    });

    it('rejects a wrong password with 401 and audits LOGIN_FAILED for that admin', async () => {
      const res = await login('root', 'wrong-password').expect(401);

      expect(res.body).toMatchObject({
        success: false,
        statusCode: 401,
        message: 'Invalid username or password',
      });
      const rows = await findAudit('LOGIN_FAILED', { adminId });
      expect(rows).toHaveLength(1);
      expect(rows[0].employeeId).toBeNull();
      expect(await prisma.refreshToken.count()).toBe(0);
    });

    it('rejects an unknown username with 401 and writes no audit row', async () => {
      const res = await login('nobody').expect(401);

      expect(res.body).toMatchObject({
        message: 'Invalid username or password',
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await prisma.documentLog.count()).toBe(0);
    });

    it('rejects an inactive admin with the same 401 message', async () => {
      const res = await login('sleeper').expect(401);

      expect(res.body).toMatchObject({
        message: 'Invalid username or password',
      });
      expect(await prisma.refreshToken.count()).toBe(0);
      expect(await findAudit('LOGIN_FAILED')).toHaveLength(1);
    });

    it('validates the body (400 for missing fields and unknown properties)', async () => {
      await http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ username: 'root' })
        .expect(400);
      await http()
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ username: 'root', password: PASSWORD, extra: true })
        .expect(400);
    });

    it('throttles the 6th login within a minute from one ip (429)', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i++) {
        await login('root', 'wrong-password', ip).expect(401);
      }
      await login('root', 'wrong-password', ip).expect(429);
      // Another client is unaffected.
      await login('root').expect(200);
    });
  });

  describe('GET /api/v1/auth/me and token validation', () => {
    it('returns the profile for a bearer token', async () => {
      const { accessToken } = await loginOk('officer');

      const res = await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect((res.body as { data: unknown }).data).toEqual({
        id: officerId,
        username: 'officer',
        fullName: 'Hr Officer',
        email: 'officer@example.com',
        role: 'OFFICER',
      });
    });

    it('accepts the access token from the edms_access cookie alone', async () => {
      const { accessToken } = await loginOk('root');

      const res = await http()
        .get('/api/v1/auth/me')
        .set('Cookie', `edms_access=${accessToken}`)
        .expect(200);

      expect((res.body as { data: { id: string } }).data.id).toBe(adminId);
    });

    it('rejects a missing token with 401', async () => {
      await http().get('/api/v1/auth/me').expect(401);
    });

    it('rejects a tampered token with 401', async () => {
      const { accessToken } = await loginOk('root');
      const [header, payload, signature] = accessToken.split('.');
      const flipped = `${signature.slice(0, -2)}${signature.endsWith('AA') ? 'BB' : 'AA'}`;

      await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${header}.${payload}.${flipped}`)
        .expect(401);
    });

    it('rejects a token whose typ is not "admin"', async () => {
      const token = signToken({ sub: adminId, role: 'ADMIN', typ: 'employee' });

      await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
    });

    it('rejects tokens with a wrong audience or a foreign secret', async () => {
      const payload = { sub: adminId, role: 'ADMIN', typ: 'admin' };
      const wrongAudience = signToken(payload, { audience: 'edms' });
      const foreignSecret = signToken(payload, {
        secret: 'x'.repeat(40),
      });

      for (const token of [wrongAudience, foreignSecret]) {
        await http()
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${token}`)
          .expect(401);
      }
    });

    it('rejects the token of an admin that was deactivated afterwards', async () => {
      const { accessToken } = await loginOk('officer');
      await prisma.adminUser.update({
        where: { id: officerId },
        data: { isActive: false },
      });

      await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);
    });

    it('takes the role from the database, not from the token', async () => {
      const { accessToken } = await loginOk('officer');
      await prisma.adminUser.update({
        where: { id: officerId },
        data: { role: AdminRole.ADMIN },
      });

      await http()
        .get('/api/v1/test-only/admin-only')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });
  });

  describe('roles', () => {
    it('lets ADMIN through and rejects OFFICER with 403 on a @Roles(ADMIN) route', async () => {
      const admin = await loginOk('root');
      const officer = await loginOk('officer');

      await http()
        .get('/api/v1/test-only/admin-only')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      await http()
        .get('/api/v1/test-only/admin-only')
        .set('Authorization', `Bearer ${officer.accessToken}`)
        .expect(403);
      await http().get('/api/v1/test-only/admin-only').expect(401);
    });

    it('lets any authenticated admin through when no @Roles is set', async () => {
      const officer = await loginOk('officer');

      await http()
        .get('/api/v1/test-only/any-admin')
        .set('Authorization', `Bearer ${officer.accessToken}`)
        .expect(200);
    });
  });

  describe('POST /api/v1/auth/refresh', () => {
    const refresh = (body: object = {}, headers: Record<string, string> = {}) =>
      http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .set(headers)
        .send(body);

    it('rotates the token, resets the cookies and keeps the family', async () => {
      const first = await loginOk('root');

      const res = await refresh({ refreshToken: first.refreshToken }).expect(
        200,
      );

      const second = (res.body as { data: AuthData }).data;
      expect(second.refreshToken).not.toBe(first.refreshToken);
      expect(second.user).toMatchObject({ id: adminId });
      const cookies = res.headers['set-cookie'] as unknown as string[];
      expect(cookies.some((c) => c.startsWith('edms_access='))).toBe(true);
      expect(cookies.some((c) => c.startsWith('edms_refresh='))).toBe(true);

      const rows = await prisma.refreshToken.findMany({
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows[0].familyId).toBe(rows[1].familyId);
      expect(rows[0].revokedAt).not.toBeNull();
      expect(rows[0].replacedById).toBe(rows[1].id);
      expect(rows[1].revokedAt).toBeNull();

      await http()
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${second.accessToken}`)
        .expect(200);
    });

    it('reads the refresh token from the cookie when the body is empty', async () => {
      const first = await loginOk('root');

      await refresh(
        {},
        { Cookie: `edms_refresh=${first.refreshToken}` },
      ).expect(200);
    });

    it('rejects a missing or unknown refresh token with 401', async () => {
      await refresh({}).expect(401);
      await refresh({ refreshToken: 'x'.repeat(64) }).expect(401);
    });

    it('treats reuse of a rotated token as theft: 401, family revoked (new token too), TOKEN_REUSE audited', async () => {
      const first = await loginOk('root');
      const second = (
        (await refresh({ refreshToken: first.refreshToken }).expect(200))
          .body as { data: AuthData }
      ).data;

      await refresh({ refreshToken: first.refreshToken }).expect(401);
      await refresh({ refreshToken: second.refreshToken }).expect(401);

      const rows = await prisma.refreshToken.findMany();
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
      // Only the replay of the rotated token is theft; presenting its
      // already-revoked successor afterwards is just a dead token.
      expect(await findAudit('TOKEN_REUSE', { adminId })).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        await prisma.documentLog.count({ where: { action: 'TOKEN_REUSE' } }),
      ).toBe(1);
    });

    it('does not audit TOKEN_REUSE for a token revoked by logout, but still 401s', async () => {
      const session = await loginOk('root');
      await http()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ refreshToken: session.refreshToken })
        .expect(200);

      await refresh({ refreshToken: session.refreshToken }).expect(401);

      expect(await findAudit('LOGOUT', { adminId })).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        await prisma.documentLog.count({ where: { action: 'TOKEN_REUSE' } }),
      ).toBe(0);
    });

    it('does not audit TOKEN_REUSE for a token of a deactivated owner', async () => {
      const first = await loginOk('officer');
      await prisma.adminUser.update({
        where: { id: officerId },
        data: { isActive: false },
      });
      await refresh({ refreshToken: first.refreshToken }).expect(401); // revokes the family
      await refresh({ refreshToken: first.refreshToken }).expect(401); // dead token

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        await prisma.documentLog.count({ where: { action: 'TOKEN_REUSE' } }),
      ).toBe(0);
    });

    it('rejects an expired refresh token', async () => {
      const first = await loginOk('root');
      await prisma.refreshToken.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      await refresh({ refreshToken: first.refreshToken }).expect(401);
    });

    it('rejects and revokes when the owner was deactivated', async () => {
      const first = await loginOk('officer');
      await prisma.adminUser.update({
        where: { id: officerId },
        data: { isActive: false },
      });

      await refresh({ refreshToken: first.refreshToken }).expect(401);

      const rows = await prisma.refreshToken.findMany();
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
    });

    it('only one of two concurrent refreshes with the same token wins', async () => {
      const first = await loginOk('root');

      const results = await Promise.all([
        refresh({ refreshToken: first.refreshToken }),
        refresh({ refreshToken: first.refreshToken }),
      ]);

      const statuses = results.map((res) => res.status).sort();
      expect(statuses[1]).toBe(401); // loser is treated as reuse
      expect([200, 401]).toContain(statuses[0]);
      const rows = await prisma.refreshToken.findMany();
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
    });
  });

  describe('POST /api/v1/auth/logout', () => {
    it('requires authentication', async () => {
      await http().post('/api/v1/auth/logout').send({}).expect(401);
    });

    it('revokes the family, clears both cookies and audits LOGOUT', async () => {
      const session = await loginOk('root');

      const res = await http()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ refreshToken: session.refreshToken })
        .expect(200);

      expect(res.body).toEqual({ success: true });
      const cookies = res.headers['set-cookie'] as unknown as string[];
      const access = cookies.find((c) => c.startsWith('edms_access='));
      const refresh = cookies.find((c) => c.startsWith('edms_refresh='));
      expect(access).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect(refresh).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect(refresh).toContain('Path=/api/v1/auth');

      const rows = await prisma.refreshToken.findMany();
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
      expect(await findAudit('LOGOUT', { adminId })).toHaveLength(1);

      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: session.refreshToken })
        .expect(401);
    });

    it('takes the refresh token from the cookie', async () => {
      const session = await loginOk('root');

      await http()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .set('Cookie', `edms_refresh=${session.refreshToken}`)
        .send({})
        .expect(200);

      const rows = await prisma.refreshToken.findMany();
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
    });

    it("silently ignores another admin's refresh token", async () => {
      const root = await loginOk('root');
      const officer = await loginOk('officer');

      await http()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${officer.accessToken}`)
        .send({ refreshToken: root.refreshToken })
        .expect(200);

      const rootRows = await prisma.refreshToken.findMany({
        where: { adminId },
      });
      expect(rootRows.every((row) => row.revokedAt === null)).toBe(true);
    });
  });
});
