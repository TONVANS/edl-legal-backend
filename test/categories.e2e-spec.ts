import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import {
  AdminRole,
  ConfidentialityLevel,
  DocumentStatus,
} from '../src/generated/prisma/client';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const CATEGORIES = '/api/v1/categories';
const TYPES = '/api/v1/document-types';
const MOBILE = '/api/v1/mobile/categories';

interface CategoryBody {
  id: number;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  documentCount?: number;
  types?: { id: number; code: string; name: string; isActive: boolean }[];
}

describe('Categories (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let config: ConfigService;
  let adminId: string;
  let adminToken: string;
  let officerToken: string;
  let ipCounter = 0;
  let docCounter = 0;

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.2.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const data = <T>(res: request.Response) => (res.body as { data: T }).data;

  async function createAdmin(username: string, role: AdminRole) {
    return prisma.adminUser.create({
      data: {
        username,
        email: `${username}@example.com`,
        fullName: `User ${username}`,
        role,
        passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      },
    });
  }

  async function loginToken(username: string): Promise<string> {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ username, password: PASSWORD })
      .expect(200);
    return data<{ accessToken: string }>(res).accessToken;
  }

  const api = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    token: string,
    body?: object,
  ) => {
    const req = http()[method](path).set('Authorization', `Bearer ${token}`);
    return body === undefined ? req : req.send(body);
  };

  const employeeToken = () =>
    new JwtService().sign(
      { employeeId: 'EDL-0001', fullName: 'Test Employee' },
      {
        secret: config.getOrThrow<string>('EDL_CORE_JWT_SECRET'),
        algorithm: 'HS256',
        issuer: config.getOrThrow<string>('EDL_CORE_JWT_ISSUER'),
        audience: config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms',
        expiresIn: 60,
      },
    );

  function insertDocument(
    categoryId: number,
    extra: {
      status?: DocumentStatus;
      confidentialityLevel?: ConfidentialityLevel;
      deletedAt?: Date | null;
      typeId?: number;
    } = {},
  ) {
    const n = ++docCounter;
    return prisma.document.create({
      data: {
        documentNumber: `TEST-${n}/EDL.HR`,
        title: `Document ${n}`,
        storageKey: `documents/2026/fake-${n}.pdf`,
        fileName: `fake-${n}.pdf`,
        fileSize: 1234,
        publishedYear: 2026,
        effectiveDate: new Date('2026-01-01T00:00:00Z'),
        categoryId,
        createdById: adminId,
        ...extra,
      },
    });
  }

  async function findAudit(action: string, where: object = {}) {
    // `logAndWait` is awaited by the service, but poll briefly to be safe.
    for (let attempt = 0; attempt < 40; attempt++) {
      const rows = await prisma.documentLog.findMany({
        where: { action, ...where },
        orderBy: { id: 'asc' },
      });
      if (rows.length > 0) {
        return rows;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return [];
  }

  const auditDetails = (row: { details: string | null }) =>
    JSON.parse(row.details ?? '{}') as Record<string, unknown>;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    config = app.get(ConfigService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    adminId = (await createAdmin('root', AdminRole.ADMIN)).id;
    await createAdmin('officer', AdminRole.OFFICER);
    adminToken = await loginToken('root');
    officerToken = await loginToken('officer');
  });

  describe('access control', () => {
    it('rejects missing and employee tokens with 401 on every admin route', async () => {
      const routes: [
        'get' | 'post' | 'patch' | 'delete',
        string,
        object | undefined,
      ][] = [
        ['get', CATEGORIES, undefined],
        ['get', `${CATEGORIES}/1`, undefined],
        ['post', CATEGORIES, { code: 'NEWCAT', name: 'New' }],
        ['patch', `${CATEGORIES}/1`, { name: 'X' }],
        ['post', `${CATEGORIES}/1/types`, { code: 'NEWTYPE', name: 'T' }],
        ['patch', `${TYPES}/1`, { name: 'X' }],
        ['delete', `${TYPES}/1`, undefined],
      ];
      for (const [method, path, body] of routes) {
        const anon = http()[method](path);
        await (body ? anon.send(body) : anon).expect(401);
        await api(method, path, employeeToken(), body).expect(401);
      }
      expect(await prisma.documentCategory.count()).toBe(6);
    });

    it('allows both ADMIN and OFFICER to create and update', async () => {
      for (const [token, code] of [
        [adminToken, 'ADMIN_MADE'],
        [officerToken, 'OFFICER_MADE'],
      ] as const) {
        const created = await api('post', CATEGORIES, token, {
          code,
          name: 'Made',
        }).expect(201);
        const { id } = data<CategoryBody>(created);
        await api('patch', `${CATEGORIES}/${id}`, token, {
          name: 'Renamed',
        }).expect(200);
      }
    });
  });

  describe('categories', () => {
    it('lists the 6 seeded categories ordered by id with types and documentCount', async () => {
      const seeded = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      await prisma.documentType.create({
        data: { code: 'T_ONE', name: 'One', categoryId: seeded[0].id },
      });
      await insertDocument(seeded[0].id, { status: DocumentStatus.DRAFT });
      await insertDocument(seeded[0].id, { status: DocumentStatus.ARCHIVED });
      await insertDocument(seeded[0].id, { deletedAt: new Date() });
      await prisma.documentCategory.update({
        where: { id: seeded[5].id },
        data: { isActive: false },
      });

      const res = await api('get', CATEGORIES, officerToken).expect(200);
      const list = data<CategoryBody[]>(res);
      expect(list.map((c) => c.id)).toEqual(seeded.map((c) => c.id));
      expect(list[0].documentCount).toBe(2); // deleted one excluded
      expect(list[0].types?.map((t) => t.code)).toEqual(['T_ONE']);
      expect(list[1].documentCount).toBe(0);
      expect(list[5].isActive).toBe(false); // inactive included by default

      const filtered = await api(
        'get',
        `${CATEGORIES}?includeInactive=false`,
        officerToken,
      ).expect(200);
      expect(data<CategoryBody[]>(filtered)).toHaveLength(5);
      await api(
        'get',
        `${CATEGORIES}?includeInactive=maybe`,
        officerToken,
      ).expect(400);
    });

    it('returns one category with its types, 404 when missing, 400 for a bad id', async () => {
      const [first] = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      await prisma.documentType.createMany({
        data: [
          { code: 'T_B', name: 'B', categoryId: first.id },
          { code: 'T_A', name: 'A', categoryId: first.id },
        ],
      });
      const res = await api(
        'get',
        `${CATEGORIES}/${first.id}`,
        officerToken,
      ).expect(200);
      expect(data<CategoryBody>(res).code).toBe(first.code);
      expect(data<CategoryBody>(res).types?.map((t) => t.code)).toEqual([
        'T_B',
        'T_A',
      ]);
      await api('get', `${CATEGORIES}/99999`, officerToken).expect(404);
      await api('get', `${CATEGORIES}/abc`, officerToken).expect(400);
    });

    it('creates a category, normalising a lower-case code, and audits it', async () => {
      const res = await api('post', CATEGORIES, officerToken, {
        code: ' circular_2026 ',
        name: ' ຫນັງສືເວຍນ ',
        description: 'Circulars',
      }).expect(201);
      const body = data<CategoryBody>(res);
      expect(body).toMatchObject({
        code: 'CIRCULAR_2026',
        name: 'ຫນັງສືເວຍນ',
        description: 'Circulars',
        isActive: true,
      });

      const [row] = await findAudit('CATEGORY_CREATE');
      expect(row.adminId).not.toBeNull();
      expect(row.employeeId).toBeNull();
      expect(auditDetails(row)).toEqual({
        categoryId: body.id,
        code: 'CIRCULAR_2026',
        name: 'ຫນັງສືເວຍນ',
      });
    });

    it('returns 409 for a duplicate code (also after normalisation)', async () => {
      await api('post', CATEGORIES, officerToken, {
        code: 'regulation',
        name: 'Dup',
      }).expect(409);
      await api('post', CATEGORIES, officerToken, {
        code: 'REGULATION',
        name: 'Dup',
      }).expect(409);
      expect(await prisma.documentCategory.count()).toBe(6);
      expect(
        await prisma.documentLog.count({
          where: { action: 'CATEGORY_CREATE' },
        }),
      ).toBe(0);
    });

    it('rejects invalid input with 400', async () => {
      const bad: object[] = [
        { code: '1ABC', name: 'x' },
        { code: 'A', name: 'x' },
        { code: 'HAS SPACE', name: 'x' },
        { code: 'HAS-DASH', name: 'x' },
        { code: 'A'.repeat(51), name: 'x' },
        { code: 'ວ່າງ', name: 'x' },
        { code: 'OKAY', name: '' },
        { code: 'OKAY', name: '   ' },
        { code: 'OKAY', name: 'n'.repeat(256) },
        { code: 'OKAY', name: 'x', description: 'd'.repeat(2001) },
        { code: 'OKAY', name: 'x', isActive: false },
        { name: 'x' },
        { code: 'OKAY' },
        { code: 123, name: 'x' },
      ];
      for (const body of bad) {
        await api('post', CATEGORIES, officerToken, body).expect(400);
      }
      expect(await prisma.documentCategory.count()).toBe(6);
    });

    it('accepts boundary lengths (2-char code, 50-char code, 255-char Lao name)', async () => {
      await api('post', CATEGORIES, officerToken, {
        code: 'AB',
        name: 'ກ'.repeat(255),
      }).expect(201);
      await api('post', CATEGORIES, officerToken, {
        code: `A${'1'.repeat(49)}`,
        name: 'x',
        description: 'd'.repeat(2000),
      }).expect(201);
    });

    it('updates name/description/isActive with a before/after audit diff', async () => {
      const [first] = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      const res = await api(
        'patch',
        `${CATEGORIES}/${first.id}`,
        officerToken,
        {
          name: 'New name',
          description: first.description, // unchanged: not in the diff
          isActive: false,
        },
      ).expect(200);
      expect(data<CategoryBody>(res)).toMatchObject({
        name: 'New name',
        isActive: false,
        code: first.code,
      });

      const rows = await findAudit('CATEGORY_UPDATE');
      expect(rows).toHaveLength(1);
      expect(auditDetails(rows[0])).toEqual({
        categoryId: first.id,
        before: { name: first.name, isActive: true },
        after: { name: 'New name', isActive: false },
      });
    });

    it('clears the description with null', async () => {
      const [first] = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      const res = await api(
        'patch',
        `${CATEGORIES}/${first.id}`,
        officerToken,
        {
          description: null,
        },
      ).expect(200);
      expect(data<CategoryBody>(res).description).toBeNull();
    });

    it('treats a no-op PATCH as success without an audit row', async () => {
      const [first] = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      await api('patch', `${CATEGORIES}/${first.id}`, officerToken, {
        name: first.name,
        isActive: true,
      }).expect(200);
      await api('patch', `${CATEGORIES}/${first.id}`, officerToken, {}).expect(
        200,
      );
      expect(
        await prisma.documentLog.count({
          where: { action: 'CATEGORY_UPDATE' },
        }),
      ).toBe(0);
    });

    it('rejects code changes, null name, unknown id and non-numeric id', async () => {
      const [first] = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      await api('patch', `${CATEGORIES}/${first.id}`, officerToken, {
        code: 'CHANGED',
      }).expect(400);
      await api('patch', `${CATEGORIES}/${first.id}`, officerToken, {
        name: null,
      }).expect(400);
      await api('patch', `${CATEGORIES}/${first.id}`, officerToken, {
        name: '',
      }).expect(400);
      await api('patch', `${CATEGORIES}/99999`, officerToken, {
        name: 'x',
      }).expect(404);
      await api('patch', `${CATEGORIES}/abc`, officerToken, {
        name: 'x',
      }).expect(400);
      const after = await prisma.documentCategory.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(after.code).toBe(first.code);
    });

    it('has no DELETE route for categories', async () => {
      await api('delete', `${CATEGORIES}/1`, adminToken).expect(404);
      expect(await prisma.documentCategory.count()).toBe(6);
    });
  });

  describe('sub-types', () => {
    let categoryId: number;

    beforeEach(async () => {
      categoryId = (
        await prisma.documentCategory.findFirstOrThrow({
          orderBy: { id: 'asc' },
        })
      ).id;
    });

    it('creates a type under a category and audits it', async () => {
      const res = await api(
        'post',
        `${CATEGORIES}/${categoryId}/types`,
        officerToken,
        { code: 'law_amend', name: 'ກົດໝາຍ', description: 'Amendments' },
      ).expect(201);
      const body = data<CategoryBody & { categoryId: number }>(res);
      expect(body).toMatchObject({
        code: 'LAW_AMEND',
        categoryId,
        isActive: true,
      });

      const [row] = await findAudit('CATEGORY_CREATE', {
        details: { contains: '"kind":"type"' },
      });
      expect(auditDetails(row)).toEqual({
        typeId: body.id,
        categoryId,
        code: 'LAW_AMEND',
        name: 'ກົດໝາຍ',
        kind: 'type',
      });
    });

    it('returns 404 for a missing category, 409 for a duplicate code (global), 400 for bad input', async () => {
      await api('post', `${CATEGORIES}/99999/types`, officerToken, {
        code: 'TYPE_X',
        name: 'x',
      }).expect(404);

      await api('post', `${CATEGORIES}/${categoryId}/types`, officerToken, {
        code: 'TYPE_X',
        name: 'x',
      }).expect(201);
      await api('post', `${CATEGORIES}/${categoryId}/types`, officerToken, {
        code: 'type_x',
        name: 'again',
      }).expect(409);
      const other = await prisma.documentCategory.findFirstOrThrow({
        where: { id: { not: categoryId } },
      });
      await api('post', `${CATEGORIES}/${other.id}/types`, officerToken, {
        code: 'TYPE_X',
        name: 'other category',
      }).expect(409);

      await api('post', `${CATEGORIES}/${categoryId}/types`, officerToken, {
        code: '9bad',
        name: 'x',
      }).expect(400);
      await api('post', `${CATEGORIES}/${categoryId}/types`, officerToken, {
        code: 'TYPE_Y',
        name: 'x',
        categoryId: other.id,
      }).expect(400);
      expect(await prisma.documentType.count()).toBe(1);
    });

    it('updates a type with an audit diff; no-op writes none; categoryId is rejected', async () => {
      const type = await prisma.documentType.create({
        data: { code: 'TYPE_U', name: 'Before', categoryId },
      });
      const other = await prisma.documentCategory.findFirstOrThrow({
        where: { id: { not: categoryId } },
      });

      const res = await api('patch', `${TYPES}/${type.id}`, officerToken, {
        name: 'After',
        isActive: false,
      }).expect(200);
      expect(data<CategoryBody>(res)).toMatchObject({
        name: 'After',
        isActive: false,
      });
      const rows = await findAudit('CATEGORY_UPDATE');
      expect(rows).toHaveLength(1);
      expect(auditDetails(rows[0])).toEqual({
        typeId: type.id,
        kind: 'type',
        before: { name: 'Before', isActive: true },
        after: { name: 'After', isActive: false },
      });

      await api('patch', `${TYPES}/${type.id}`, officerToken, {
        name: 'After',
      }).expect(200);
      expect(
        await prisma.documentLog.count({
          where: { action: 'CATEGORY_UPDATE' },
        }),
      ).toBe(1);

      await api('patch', `${TYPES}/${type.id}`, officerToken, {
        categoryId: other.id,
      }).expect(400);
      await api('patch', `${TYPES}/${type.id}`, officerToken, {
        code: 'OTHER',
      }).expect(400);
      await api('patch', `${TYPES}/99999`, officerToken, {
        name: 'x',
      }).expect(404);
      const unchanged = await prisma.documentType.findUniqueOrThrow({
        where: { id: type.id },
      });
      expect(unchanged.categoryId).toBe(categoryId);
    });

    it('deletes an unused type and audits it', async () => {
      const type = await prisma.documentType.create({
        data: { code: 'TYPE_D', name: 'Delete me', categoryId },
      });
      await api('delete', `${TYPES}/${type.id}`, officerToken).expect(200);
      expect(await prisma.documentType.count()).toBe(0);

      const rows = await findAudit('CATEGORY_UPDATE');
      expect(rows).toHaveLength(1);
      expect(auditDetails(rows[0])).toEqual({ typeId: type.id, deleted: true });

      await api('delete', `${TYPES}/${type.id}`, officerToken).expect(404);
      await api('delete', `${TYPES}/abc`, officerToken).expect(400);
    });

    it('refuses to delete a type referenced by a document (even a soft-deleted one)', async () => {
      const type = await prisma.documentType.create({
        data: { code: 'TYPE_R', name: 'Referenced', categoryId },
      });
      const doc = await insertDocument(categoryId, {
        typeId: type.id,
        deletedAt: new Date(),
      });

      const res = await api(
        'delete',
        `${TYPES}/${type.id}`,
        officerToken,
      ).expect(409);
      expect((res.body as { message: string }).message).toMatch(/deactivate/i);
      expect(await prisma.documentType.count()).toBe(1);
      const kept = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(kept.typeId).toBe(type.id);
      expect(
        await prisma.documentLog.count({
          where: { action: 'CATEGORY_UPDATE' },
        }),
      ).toBe(0);

      // Deactivating is the documented alternative.
      await api('patch', `${TYPES}/${type.id}`, officerToken, {
        isActive: false,
      }).expect(200);
    });
  });

  describe('GET /api/v1/mobile/categories', () => {
    it('rejects missing and admin tokens with 401', async () => {
      await http().get(MOBILE).expect(401);
      await api('get', MOBILE, adminToken).expect(401);
      await api('get', MOBILE, officerToken).expect(401);
    });

    it('counts only mobile-visible documents and hides inactive categories and types', async () => {
      const [cat1, cat2, cat3] = await prisma.documentCategory.findMany({
        orderBy: { id: 'asc' },
      });
      await prisma.documentCategory.update({
        where: { id: cat3.id },
        data: { isActive: false },
      });
      await prisma.documentType.createMany({
        data: [
          { code: 'T_ACTIVE_2', name: 'Active 2', categoryId: cat1.id },
          { code: 'T_ACTIVE_1', name: 'Active 1', categoryId: cat1.id },
          {
            code: 'T_INACTIVE',
            name: 'Inactive',
            categoryId: cat1.id,
            isActive: false,
          },
        ],
      });

      // cat1: only the first two rows are mobile-visible.
      await insertDocument(cat1.id, {
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
      });
      await insertDocument(cat1.id, {
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
      });
      await insertDocument(cat1.id, {
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.CONFIDENTIAL,
      });
      await insertDocument(cat1.id, {
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.SECRET,
      });
      await insertDocument(cat1.id, {
        status: DocumentStatus.DRAFT,
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
      });
      await insertDocument(cat1.id, {
        status: DocumentStatus.ARCHIVED,
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
      });
      await insertDocument(cat1.id, {
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
        deletedAt: new Date(),
      });
      // cat2 has one visible document, cat3 (inactive) has one too.
      await insertDocument(cat2.id, { status: DocumentStatus.PUBLISHED });
      await insertDocument(cat3.id, { status: DocumentStatus.PUBLISHED });

      const res = await http()
        .get(MOBILE)
        .set('Authorization', `Bearer ${employeeToken()}`)
        .expect(200);
      const list = data<CategoryBody[]>(res);

      expect(list.map((c) => c.id)).toEqual(
        (
          await prisma.documentCategory.findMany({
            where: { isActive: true },
            orderBy: { id: 'asc' },
          })
        ).map((c) => c.id),
      );
      expect(list).toHaveLength(5);
      expect(list.find((c) => c.id === cat3.id)).toBeUndefined();
      expect(list[0]).toEqual({
        id: cat1.id,
        code: cat1.code,
        name: cat1.name,
        description: cat1.description,
        documentCount: 2,
        types: [
          {
            id: expect.any(Number) as number,
            code: 'T_ACTIVE_2',
            name: 'Active 2',
          },
          {
            id: expect.any(Number) as number,
            code: 'T_ACTIVE_1',
            name: 'Active 1',
          },
        ],
      });
      expect(list[1].documentCount).toBe(1);
      expect(list[2].documentCount).toBe(0);
      expect(list[2].types).toEqual([]);
    });
  });
});
