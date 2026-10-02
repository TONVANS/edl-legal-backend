import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AdminRole } from '../src/generated/prisma/client';
import { RefreshTokenService } from '../src/modules/auth/refresh-token.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const NEW_PASSWORD = 'An0ther!Passw0rd-2';
const BASE = '/api/v1/admin/users';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

interface AuthData {
  accessToken: string;
  refreshToken: string;
}

interface UserBody {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

describe('Admin users (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let config: ConfigService;
  let rootId: string;
  let officerId: string;
  let ipCounter = 0;
  /** Every response body seen by the tests, to prove passwordHash never leaks. */
  let bodies: unknown[] = [];

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

  const login = (username: string, password = PASSWORD) =>
    http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ username, password });

  async function loginOk(username: string, password = PASSWORD) {
    const res = await login(username, password).expect(200);
    return (res.body as { data: AuthData }).data;
  }

  /** Authenticated admin-API call that records the response body. */
  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token: string,
    body?: object,
  ) => {
    const req = http()
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Forwarded-For', nextIp());
    req.on('response', (res: request.Response) => {
      bodies.push(res.body);
    });
    return body === undefined ? req : req.send(body);
  };

  const data = <T>(res: request.Response) => (res.body as { data: T }).data;

  async function createAdmin(
    username: string,
    role: AdminRole = AdminRole.OFFICER,
    extra: { isActive?: boolean; createdAt?: Date; fullName?: string } = {},
  ) {
    return prisma.adminUser.create({
      data: {
        username,
        email: `${username}@example.com`,
        fullName: extra.fullName ?? `User ${username}`,
        role,
        isActive: extra.isActive ?? true,
        ...(extra.createdAt && { createdAt: extra.createdAt }),
        passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      },
    });
  }

  async function findAudit(action: string, where: object = {}) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const rows = await prisma.documentLog.findMany({
        where: { action, ...where },
        orderBy: { createdAt: 'asc' },
      });
      if (rows.length > 0) {
        return rows;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return [];
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    config = app.get(ConfigService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    bodies = [];
    rootId = (await createAdmin('root', AdminRole.ADMIN)).id;
    officerId = (await createAdmin('officer', AdminRole.OFFICER)).id;
  });

  afterEach(() => {
    expect(JSON.stringify(bodies)).not.toMatch(
      /passwordHash|password_hash|argon2/,
    );
  });

  describe('access control', () => {
    it('rejects an OFFICER with 403 on every route', async () => {
      const { accessToken } = await loginOk('officer');
      const calls = [
        api('get', BASE, accessToken),
        api('get', `${BASE}/${rootId}`, accessToken),
        api('post', BASE, accessToken, {
          username: 'newbie',
          email: 'newbie@example.com',
          fullName: 'New Bie',
          password: PASSWORD,
        }),
        api('patch', `${BASE}/${officerId}`, accessToken, { fullName: 'X' }),
        api('post', `${BASE}/${officerId}/reset-password`, accessToken, {
          newPassword: NEW_PASSWORD,
        }),
      ];
      for (const res of await Promise.all(calls)) {
        expect(res.status).toBe(403);
      }
      expect(await prisma.adminUser.count()).toBe(2);
    });

    it('rejects requests without a token and employee tokens with 401', async () => {
      await http().get(BASE).expect(401);

      const employeeToken = new JwtService().sign(
        { employeeId: 'EDL-0001', fullName: 'Test Employee' },
        {
          secret: config.getOrThrow<string>('EDL_CORE_JWT_SECRET'),
          algorithm: 'HS256',
          issuer: config.getOrThrow<string>('EDL_CORE_JWT_ISSUER'),
          audience: config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms',
          expiresIn: 60,
        },
      );
      await http()
        .get(BASE)
        .set('Authorization', `Bearer ${employeeToken}`)
        .expect(401);
      await http()
        .post(BASE)
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({})
        .expect(401);
    });
  });

  describe('POST /api/v1/admin/users', () => {
    const valid = {
      username: 'New.User-1',
      email: 'New.User@Example.com',
      fullName: 'New User',
      password: 'Sup3r-secret-pass',
    };

    it('creates an OFFICER by default, normalises username/email, hashes with argon2id and audits without the password', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('post', BASE, accessToken, valid).expect(201);

      const user = data<UserBody>(res);
      expect(user).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        username: 'new.user-1',
        email: 'new.user@example.com',
        fullName: 'New User',
        role: 'OFFICER',
        isActive: true,
        createdAt: expect.any(String) as string,
        updatedAt: expect.any(String) as string,
      });
      const stored = await prisma.adminUser.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
      expect(await argon2.verify(stored.passwordHash, valid.password)).toBe(
        true,
      );

      const audit = await findAudit('USER_CREATE', { adminId: rootId });
      expect(audit).toHaveLength(1);
      expect(JSON.parse(audit[0].details!)).toEqual({
        userId: user.id,
        username: 'new.user-1',
        role: 'OFFICER',
      });
      expect(audit[0].details).not.toContain(valid.password);

      // The new user can log in right away, in any username case.
      await loginOk('new.user-1', valid.password);
      await loginOk('New.User-1', valid.password);
      await loginOk('NEW.USER-1', valid.password);
    });

    it('creates an ADMIN when asked to', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('post', BASE, accessToken, {
        ...valid,
        role: 'ADMIN',
      }).expect(201);

      expect(data<UserBody>(res).role).toBe('ADMIN');
    });

    it('rejects a duplicate username (any case) with 409', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('post', BASE, accessToken, {
        ...valid,
        username: 'ROOT',
      }).expect(409);

      expect(res.body).toMatchObject({
        success: false,
        statusCode: 409,
        message: expect.stringMatching(/username/i) as string,
      });
      expect(await prisma.adminUser.count()).toBe(2);
    });

    it('rejects a duplicate email in a different case with 409', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('post', BASE, accessToken, {
        ...valid,
        email: 'Officer@EXAMPLE.com',
      }).expect(409);

      expect(res.body).toMatchObject({
        statusCode: 409,
        message: expect.stringMatching(/email/i) as string,
      });
      expect(await prisma.adminUser.count()).toBe(2);
    });

    it('rejects invalid input with 400', async () => {
      const { accessToken } = await loginOk('root');
      const invalid: object[] = [
        { ...valid, password: 'short-pw' }, // weak: < 12 chars
        { ...valid, password: 'x'.repeat(129) },
        { ...valid, username: 'ab' },
        { ...valid, username: 'has space' },
        { ...valid, email: 'not-an-email' },
        { ...valid, fullName: '' },
        { ...valid, role: 'SUPERUSER' },
        { ...valid, isActive: false }, // unknown property
      ];
      for (const body of invalid) {
        await api('post', BASE, accessToken, body).expect(400);
      }
      expect(await prisma.adminUser.count()).toBe(2);
    });
  });

  describe('GET /api/v1/admin/users', () => {
    beforeEach(async () => {
      // 5 more users with strictly increasing creation times.
      const start = Date.now() + 60_000;
      await createAdmin('alice', AdminRole.ADMIN, {
        createdAt: new Date(start + 1000),
        fullName: 'Alice Wonder',
      });
      await createAdmin('bob', AdminRole.OFFICER, {
        createdAt: new Date(start + 2000),
        fullName: 'Bob Builder',
      });
      await createAdmin('carol', AdminRole.OFFICER, {
        createdAt: new Date(start + 3000),
        isActive: false,
        fullName: 'Carol Singer',
      });
      await createAdmin('dave', AdminRole.OFFICER, {
        createdAt: new Date(start + 4000),
        fullName: 'Dave Wonderland',
      });
      await createAdmin('erin', AdminRole.ADMIN, {
        createdAt: new Date(start + 5000),
        isActive: false,
      });
    });

    const list = async (query: string) => {
      const { accessToken } = await loginOk('root');
      const res = await api('get', `${BASE}${query}`, accessToken).expect(200);
      return res.body as {
        success: boolean;
        data: UserBody[];
        meta: {
          total: number;
          page: number;
          limit: number;
          totalPages: number;
        };
      };
    };

    it('paginates (default page 1, limit 20) newest first, with meta', async () => {
      const body = await list('');

      expect(body.success).toBe(true);
      expect(body.meta).toEqual({
        total: 7,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
      expect(body.data.map((u) => u.username)).toEqual([
        'erin',
        'dave',
        'carol',
        'bob',
        'alice',
        expect.any(String) as string,
        expect.any(String) as string,
      ]);
    });

    it('returns the requested page and limit', async () => {
      const page2 = await list('?page=2&limit=3');

      expect(page2.meta).toEqual({
        total: 7,
        page: 2,
        limit: 3,
        totalPages: 3,
      });
      expect(page2.data.map((u) => u.username)).toEqual([
        'bob',
        'alice',
        expect.any(String) as string,
      ]);

      const beyond = await list('?page=9&limit=3');
      expect(beyond.data).toEqual([]);
      expect(beyond.meta.total).toBe(7);
    });

    it('filters by role and isActive', async () => {
      const admins = await list('?role=ADMIN');
      expect(admins.meta.total).toBe(3);
      expect(admins.data.every((u) => u.role === 'ADMIN')).toBe(true);

      const inactive = await list('?isActive=false');
      expect(inactive.data.map((u) => u.username)).toEqual(['erin', 'carol']);

      const activeOfficers = await list('?role=OFFICER&isActive=true');
      expect(activeOfficers.data.map((u) => u.username)).toEqual([
        'dave',
        'bob',
        'officer',
      ]);
    });

    it('searches username, fullName and email case-insensitively', async () => {
      expect(
        (await list('?search=WONDER')).data.map((u) => u.username),
      ).toEqual(['dave', 'alice']);
      expect((await list('?search=Bob')).data.map((u) => u.username)).toEqual([
        'bob',
      ]);
      expect(
        (await list('?search=carol@EXAMPLE')).data.map((u) => u.username),
      ).toEqual(['carol']);
      expect((await list('?search=nomatch')).meta.total).toBe(0);
    });

    it('treats % and _ in the search text literally', async () => {
      expect((await list('?search=%25')).meta.total).toBe(0);
      expect((await list('?search=_')).meta.total).toBe(0);
      expect((await list('?search=%5C')).meta.total).toBe(0);
    });

    it('rejects invalid query parameters with 400', async () => {
      const { accessToken } = await loginOk('root');
      for (const query of [
        '?page=0',
        '?limit=0',
        '?limit=101',
        '?page=abc',
        '?role=NOPE',
        '?isActive=maybe',
        '?unknown=1',
      ]) {
        await api('get', `${BASE}${query}`, accessToken).expect(400);
      }
    });
  });

  describe('GET /api/v1/admin/users/:id', () => {
    it('returns the user view', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('get', `${BASE}/${officerId}`, accessToken).expect(
        200,
      );

      expect(data<UserBody>(res)).toMatchObject({
        id: officerId,
        username: 'officer',
        role: 'OFFICER',
        isActive: true,
      });
    });

    it('returns 404 for an unknown id and 400 for a malformed one', async () => {
      const { accessToken } = await loginOk('root');

      await api('get', `${BASE}/${UNKNOWN_ID}`, accessToken).expect(404);
      await api('get', `${BASE}/not-a-uuid`, accessToken).expect(400);
    });
  });

  describe('PATCH /api/v1/admin/users/:id', () => {
    it('updates fields, normalises the email and audits only the changed fields', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('patch', `${BASE}/${officerId}`, accessToken, {
        email: 'Renamed@Example.com',
        fullName: 'Hr Officer',
        isActive: true, // unchanged
      }).expect(200);

      expect(data<UserBody>(res)).toMatchObject({
        email: 'renamed@example.com',
        fullName: 'Hr Officer',
      });
      const audit = await findAudit('USER_UPDATE', { adminId: rootId });
      expect(audit).toHaveLength(1);
      expect(JSON.parse(audit[0].details!)).toEqual({
        userId: officerId,
        before: { email: 'officer@example.com', fullName: 'User officer' },
        after: { email: 'renamed@example.com', fullName: 'Hr Officer' },
      });
    });

    it('is a no-op without changes: no audit row, sessions untouched', async () => {
      const root = await loginOk('root');
      const officer = await loginOk('officer');

      await api('patch', `${BASE}/${officerId}`, root.accessToken, {
        role: 'OFFICER',
        isActive: true,
      }).expect(200);

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        await prisma.documentLog.count({ where: { action: 'USER_UPDATE' } }),
      ).toBe(0);
      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: officer.refreshToken })
        .expect(200);
    });

    it('returns 409 when the email belongs to another admin', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('patch', `${BASE}/${officerId}`, accessToken, {
        email: 'ROOT@example.com',
      }).expect(409);

      expect(res.body).toMatchObject({
        message: expect.stringMatching(/email/i) as string,
      });
    });

    it('returns 404 for an unknown id and 400 for invalid or unknown fields', async () => {
      const { accessToken } = await loginOk('root');

      await api('patch', `${BASE}/${UNKNOWN_ID}`, accessToken, {
        fullName: 'X',
      }).expect(404);
      for (const body of [
        { role: 'GOD' },
        { isActive: 'yes' },
        { email: 'nope' },
        { fullName: null },
        { username: 'renamed' },
        { password: 'x'.repeat(12) },
      ]) {
        await api('patch', `${BASE}/${officerId}`, accessToken, body).expect(
          400,
        );
      }
    });

    it('a role change revokes the refresh tokens: the old one is rejected', async () => {
      const root = await loginOk('root');
      const officer = await loginOk('officer');

      await api('patch', `${BASE}/${officerId}`, root.accessToken, {
        role: 'ADMIN',
      }).expect(200);

      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: officer.refreshToken })
        .expect(401);
      expect(
        (
          await prisma.refreshToken.findMany({ where: { adminId: officerId } })
        ).every((row) => row.revokedAt !== null),
      ).toBe(true);
      // They can log in again and now hold the new role.
      const again = await loginOk('officer');
      await api('get', BASE, again.accessToken).expect(200);
      const audit = await findAudit('USER_UPDATE', { adminId: rootId });
      expect(JSON.parse(audit[0].details!)).toMatchObject({
        before: { role: 'OFFICER' },
        after: { role: 'ADMIN' },
      });
    });

    it('deactivation kills the access token (strategy reloads isActive) and the refresh token', async () => {
      const root = await loginOk('root');
      const officer = await loginOk('officer');
      await api('get', '/api/v1/auth/me', officer.accessToken).expect(200);

      await api('patch', `${BASE}/${officerId}`, root.accessToken, {
        isActive: false,
      }).expect(200);

      await api('get', '/api/v1/auth/me', officer.accessToken).expect(401);
      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: officer.refreshToken })
        .expect(401);
      await login('officer').expect(401);
    });

    it('reactivation does not revoke anything and allows login again', async () => {
      await prisma.adminUser.update({
        where: { id: officerId },
        data: { isActive: false },
      });
      const root = await loginOk('root');

      await api('patch', `${BASE}/${officerId}`, root.accessToken, {
        isActive: true,
      }).expect(200);

      await loginOk('officer');
    });

    it('does not let an admin deactivate their own account (409)', async () => {
      await createAdmin('second', AdminRole.ADMIN);
      const { accessToken } = await loginOk('root');

      const res = await api('patch', `${BASE}/${rootId}`, accessToken, {
        isActive: false,
      }).expect(409);

      expect(res.body).toMatchObject({ statusCode: 409 });
      expect(
        (await prisma.adminUser.findUniqueOrThrow({ where: { id: rootId } }))
          .isActive,
      ).toBe(true);
    });

    it('does not let the last active ADMIN be demoted, even by themselves (409)', async () => {
      const { accessToken } = await loginOk('root');

      const res = await api('patch', `${BASE}/${rootId}`, accessToken, {
        role: 'OFFICER',
      }).expect(409);

      expect(res.body).toMatchObject({
        message: expect.stringMatching(/active ADMIN/) as string,
      });
      expect(
        (await prisma.adminUser.findUniqueOrThrow({ where: { id: rootId } }))
          .role,
      ).toBe('ADMIN');
      // The rejected change left no trace: the session still works.
      await api('get', BASE, accessToken).expect(200);
    });

    it('does not count inactive admins as a safety net', async () => {
      await createAdmin('ghost', AdminRole.ADMIN, { isActive: false });
      const { accessToken } = await loginOk('root');

      await api('patch', `${BASE}/${rootId}`, accessToken, {
        role: 'OFFICER',
      }).expect(409);
    });

    it('allows demoting an ADMIN while another active ADMIN remains', async () => {
      const other = await createAdmin('second', AdminRole.ADMIN);
      const { accessToken } = await loginOk('root');

      await api('patch', `${BASE}/${other.id}`, accessToken, {
        role: 'OFFICER',
      }).expect(200);
      await api('patch', `${BASE}/${rootId}`, accessToken, {
        role: 'OFFICER',
      }).expect(409); // now root is the last one
    });

    it('serialises two concurrent demotions of the last two admins: exactly one wins', async () => {
      const other = await createAdmin('second', AdminRole.ADMIN);
      const rootSession = await loginOk('root');
      const otherSession = await loginOk('second');

      const results = await Promise.all([
        api('patch', `${BASE}/${other.id}`, rootSession.accessToken, {
          role: 'OFFICER',
        }),
        api('patch', `${BASE}/${rootId}`, otherSession.accessToken, {
          role: 'OFFICER',
        }),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.adminUser.count({
          where: { role: 'ADMIN', isActive: true },
        }),
      ).toBe(1);
    });
  });

  describe('atomic revocation', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    const failRevocation = () => {
      // The forced failure is logged by the exception filter: keep output clean.
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      return jest
        .spyOn(app.get(RefreshTokenService), 'revokeAllForAdmin')
        .mockRejectedValueOnce(new Error('revoke failed'));
    };

    it('rolls back a deactivation / role change when revoking sessions fails (no audit row)', async () => {
      const root = await loginOk('root');
      const officer = await loginOk('officer');

      failRevocation();
      await api('patch', `${BASE}/${officerId}`, root.accessToken, {
        isActive: false,
        role: 'ADMIN',
      }).expect(500);

      const stored = await prisma.adminUser.findUniqueOrThrow({
        where: { id: officerId },
      });
      expect(stored).toMatchObject({ isActive: true, role: 'OFFICER' });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        await prisma.documentLog.count({ where: { action: 'USER_UPDATE' } }),
      ).toBe(0);
      // Sessions are untouched and the officer is still usable.
      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: officer.refreshToken })
        .expect(200);
    });

    it('rolls back a password reset when revoking sessions fails', async () => {
      const root = await loginOk('root');
      const before = await prisma.adminUser.findUniqueOrThrow({
        where: { id: officerId },
      });

      failRevocation();
      await api(
        'post',
        `${BASE}/${officerId}/reset-password`,
        root.accessToken,
        { newPassword: NEW_PASSWORD },
      ).expect(500);

      const after = await prisma.adminUser.findUniqueOrThrow({
        where: { id: officerId },
      });
      expect(after.passwordHash).toBe(before.passwordHash);
      await loginOk('officer', PASSWORD);
    });

    it('rolls back a self password change when revoking sessions fails', async () => {
      const session = await loginOk('officer');
      const before = await prisma.adminUser.findUniqueOrThrow({
        where: { id: officerId },
      });

      failRevocation();
      await api('patch', '/api/v1/auth/me/password', session.accessToken, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(500);

      const after = await prisma.adminUser.findUniqueOrThrow({
        where: { id: officerId },
      });
      expect(after.passwordHash).toBe(before.passwordHash);
      await loginOk('officer', PASSWORD);
    });
  });

  describe('POST /api/v1/admin/users/:id/reset-password', () => {
    it('re-hashes, revokes all refresh tokens of the user and audits passwordReset', async () => {
      const root = await loginOk('root');
      const officer = await loginOk('officer');

      const res = await api(
        'post',
        `${BASE}/${officerId}/reset-password`,
        root.accessToken,
        { newPassword: NEW_PASSWORD },
      ).expect(200);

      expect(res.body).toEqual({ success: true });
      await login('officer', PASSWORD).expect(401);
      await loginOk('officer', NEW_PASSWORD);
      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: officer.refreshToken })
        .expect(401);
      const stored = await prisma.adminUser.findUniqueOrThrow({
        where: { id: officerId },
      });
      expect(stored.passwordHash).toMatch(/^\$argon2id\$/);

      const audit = await findAudit('USER_UPDATE', { adminId: rootId });
      expect(audit).toHaveLength(1);
      expect(JSON.parse(audit[0].details!)).toEqual({
        userId: officerId,
        passwordReset: true,
      });
      expect(audit[0].details).not.toContain(NEW_PASSWORD);
    });

    it('validates the body and the id', async () => {
      const { accessToken } = await loginOk('root');

      await api('post', `${BASE}/${officerId}/reset-password`, accessToken, {
        newPassword: 'short',
      }).expect(400);
      await api('post', `${BASE}/${officerId}/reset-password`, accessToken, {
        newPassword: NEW_PASSWORD,
        extra: 1,
      }).expect(400);
      await api('post', `${BASE}/${UNKNOWN_ID}/reset-password`, accessToken, {
        newPassword: NEW_PASSWORD,
      }).expect(404);
      await api('post', `${BASE}/nope/reset-password`, accessToken, {
        newPassword: NEW_PASSWORD,
      }).expect(400);
      await loginOk('officer', PASSWORD); // untouched by the failed attempts
    });
  });

  describe('PATCH /api/v1/auth/me/password', () => {
    const changePassword = (token: string, body: object) =>
      api('patch', '/api/v1/auth/me/password', token, body);

    it('rejects a wrong current password and changes nothing', async () => {
      const session = await loginOk('officer');

      await changePassword(session.accessToken, {
        currentPassword: 'wrong-password-123',
        newPassword: NEW_PASSWORD,
      }).expect(400);

      await loginOk('officer', PASSWORD);
      await http()
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', nextIp())
        .send({ refreshToken: session.refreshToken })
        .expect(200);
    });

    it('changes the password, revokes all refresh tokens and audits passwordChanged', async () => {
      const first = await loginOk('officer');
      const second = await loginOk('officer'); // another session

      const res = await changePassword(first.accessToken, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(200);

      expect(res.body).toEqual({ success: true });
      for (const session of [first, second]) {
        await http()
          .post('/api/v1/auth/refresh')
          .set('X-Forwarded-For', nextIp())
          .send({ refreshToken: session.refreshToken })
          .expect(401);
      }
      await login('officer', PASSWORD).expect(401);
      await loginOk('officer', NEW_PASSWORD);

      const audit = await findAudit('USER_UPDATE', { adminId: officerId });
      expect(audit).toHaveLength(1);
      expect(JSON.parse(audit[0].details!)).toEqual({ passwordChanged: true });
      expect(audit[0].details).not.toContain(NEW_PASSWORD);
    });

    it('validates the body and requires authentication', async () => {
      const { accessToken } = await loginOk('officer');

      await changePassword(accessToken, {
        currentPassword: PASSWORD,
        newPassword: 'short',
      }).expect(400);
      await changePassword(accessToken, { newPassword: NEW_PASSWORD }).expect(
        400,
      );
      await http()
        .patch('/api/v1/auth/me/password')
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(401);
    });

    it('is throttled to 5 attempts per minute per client (429)', async () => {
      const { accessToken } = await loginOk('officer');
      const ip = nextIp();
      const attempt = () =>
        http()
          .patch('/api/v1/auth/me/password')
          .set('Authorization', `Bearer ${accessToken}`)
          .set('X-Forwarded-For', ip)
          .send({
            currentPassword: 'wrong-password-123',
            newPassword: NEW_PASSWORD,
          });

      for (let i = 0; i < 5; i++) {
        await attempt().expect(400);
      }
      await attempt().expect(429);
    });
  });
});
