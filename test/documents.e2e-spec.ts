import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { MAX_PDF_SIZE } from '../src/common/utils/file-helper';
import {
  AdminRole,
  ConfidentialityLevel,
  DocumentStatus,
} from '../src/generated/prisma/client';
import { AuditService } from '../src/modules/audit/audit.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const DOCUMENTS = '/api/v1/documents';
const STATS = '/api/v1/admin/stats';
const TEST_STORAGE_ROOT = path.resolve('D:/EDMS/uploads-test');

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF',
);
const PDF_2 = Buffer.from(
  '%PDF-1.7\n2 0 obj\n<< /Type /Pages >>\nendobj\ntrailer\n<< /Root 2 0 R >>\n%%EOF-REPLACEMENT',
);
const LAO_NAME = 'ຂໍ້ຕົກລົງ-ທົດສອບ.pdf';
const LAO_TITLE = 'ຂໍ້ຕົກລົງວ່າດ້ວຍການຄຸ້ມຄອງເອກະສານ';

interface DocBody {
  id: string;
  documentNumber: string;
  title: string;
  summary: string | null;
  fileName: string;
  fileSize: number;
  status: DocumentStatus;
  publishedYear: number;
  confidentialityLevel: ConfidentialityLevel;
  effectiveDate: string;
  expiryDate: string | null;
  categoryId: number;
  typeId: number | null;
  category?: { id: number; code: string; name: string };
  type?: { id: number; code: string; name: string } | null;
  createdBy?: { id: string; fullName: string };
  updatedBy?: { id: string; fullName: string } | null;
  bookmarkCount?: number;
  notificationCount?: number;
  storageKey?: string;
}

interface ListBody {
  success: boolean;
  data: DocBody[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

/** Recursively lists regular files under `dir` (empty when it is missing). */
function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

function cleanTestStorage(): void {
  // Safety net: only ever remove the dedicated e2e storage directory.
  if (
    path.resolve(TEST_STORAGE_ROOT) !== path.resolve('D:/EDMS/uploads-test')
  ) {
    throw new Error('Refusing to clean an unexpected storage path');
  }
  fs.rmSync(path.join(TEST_STORAGE_ROOT, 'documents'), {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}

describe('Documents (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let config: ConfigService;
  let adminId: string;
  let adminToken: string;
  let officerToken: string;
  let ipCounter = 0;
  let docCounter = 0;
  let catA: number;
  let catB: number;
  let catInactive: number;
  let typeA: number;
  let typeAInactive: number;
  let typeB: number;

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const data = <T>(res: request.Response) => (res.body as { data: T }).data;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const storedFiles = () => listFiles(TEST_STORAGE_ROOT);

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

  function validFields(overrides: Record<string, string> = {}) {
    const n = ++docCounter;
    return {
      documentNumber: `${String(n).padStart(4, '0')}/EDL.HR`,
      title: `Document ${n}`,
      effectiveDate: '2026-03-01T00:00:00Z',
      categoryId: String(catA),
      ...overrides,
    };
  }

  /** multipart POST/PATCH with optional file; `file: null` sends no file part. */
  function multipart(
    method: 'post' | 'patch',
    url: string,
    token: string,
    fields: Record<string, string>,
    file: { buffer: Buffer; filename: string } | null = {
      buffer: PDF,
      filename: 'doc.pdf',
    },
  ) {
    let req = http()[method](url).set(auth(token));
    for (const [key, value] of Object.entries(fields)) {
      req = req.field(key, value);
    }
    if (file) {
      req = req.attach('file', file.buffer, {
        filename: file.filename,
        contentType: 'application/pdf',
      });
    }
    return req;
  }

  const upload = (
    fields: Record<string, string> = {},
    file?: { buffer: Buffer; filename: string } | null,
    token = officerToken,
  ) => multipart('post', DOCUMENTS, token, validFields(fields), file);

  async function createDoc(
    fields: Record<string, string> = {},
    file?: { buffer: Buffer; filename: string } | null,
  ): Promise<DocBody> {
    const res = await upload(fields, file).expect(201);
    return data<DocBody>(res);
  }

  async function auditRows(action: string, documentId?: string) {
    await audit.flush();
    return prisma.documentLog.findMany({
      where: { action, ...(documentId && { documentId }) },
      orderBy: { id: 'asc' },
    });
  }

  const details = (row: { details: string | null }) =>
    JSON.parse(row.details ?? '{}') as Record<string, unknown>;

  beforeAll(async () => {
    cleanTestStorage();
    ({ app, prisma, audit } = await createTestApp());
    config = app.get(ConfigService);
    expect(path.resolve(config.getOrThrow<string>('STORAGE_LOCAL_ROOT'))).toBe(
      TEST_STORAGE_ROOT,
    );
  });

  afterAll(async () => {
    await app.close();
    cleanTestStorage();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    cleanTestStorage();
    adminId = (await createAdmin('root', AdminRole.ADMIN)).id;
    await createAdmin('officer', AdminRole.OFFICER);
    adminToken = await loginToken('root');
    officerToken = await loginToken('officer');

    const categories = await prisma.documentCategory.findMany({
      orderBy: { id: 'asc' },
    });
    catA = categories[0].id;
    catB = categories[1].id;
    catInactive = categories[2].id;
    await prisma.documentCategory.update({
      where: { id: catInactive },
      data: { isActive: false },
    });
    typeA = (
      await prisma.documentType.create({
        data: { code: 'TYPE_A', name: 'Type A', categoryId: catA },
      })
    ).id;
    typeAInactive = (
      await prisma.documentType.create({
        data: {
          code: 'TYPE_A_OFF',
          name: 'Type A off',
          categoryId: catA,
          isActive: false,
        },
      })
    ).id;
    typeB = (
      await prisma.documentType.create({
        data: { code: 'TYPE_B', name: 'Type B', categoryId: catB },
      })
    ).id;
  });

  describe('access control', () => {
    it('rejects missing and employee tokens with 401 on every route', async () => {
      const id = '00000000-0000-4000-8000-000000000001';
      const routes: ['get' | 'post' | 'patch' | 'delete', string][] = [
        ['post', DOCUMENTS],
        ['get', DOCUMENTS],
        ['get', `${DOCUMENTS}/${id}`],
        ['patch', `${DOCUMENTS}/${id}`],
        ['delete', `${DOCUMENTS}/${id}`],
        ['get', `${DOCUMENTS}/${id}/stream`],
        ['get', STATS],
      ];
      for (const [method, url] of routes) {
        await http()[method](url).expect(401);
        await http()[method](url).set(auth(employeeToken())).expect(401);
      }
      expect(await prisma.document.count()).toBe(0);
    });

    it('allows both ADMIN and OFFICER', async () => {
      await upload({}, undefined, adminToken).expect(201);
      await upload({}, undefined, officerToken).expect(201);
      await http().get(STATS).set(auth(adminToken)).expect(200);
      await http().get(STATS).set(auth(officerToken)).expect(200);
    });
  });

  describe('create', () => {
    it('creates a DRAFT with Lao title/filename, derived year and stored file', async () => {
      const res = await upload(
        {
          title: LAO_TITLE,
          effectiveDate: '2025-12-31T17:00:00Z', // 2026-01-01 in Vientiane
          summary: ' summary text ',
          typeId: String(typeA),
          confidentialityLevel: 'PUBLIC',
          expiryDate: '2027-01-01',
        },
        { buffer: PDF, filename: LAO_NAME },
      ).expect(201);
      const body = data<DocBody>(res);

      expect(body).toMatchObject({
        title: LAO_TITLE,
        fileName: LAO_NAME,
        fileSize: PDF.length,
        status: 'DRAFT',
        publishedYear: 2026,
        summary: 'summary text',
        confidentialityLevel: 'PUBLIC',
        categoryId: catA,
        typeId: typeA,
        bookmarkCount: 0,
        notificationCount: 0,
      });
      expect(body.category).toMatchObject({ id: catA });
      expect(body.type).toMatchObject({ id: typeA, code: 'TYPE_A' });
      expect(body.createdBy).toEqual({
        id: expect.any(String) as string,
        fullName: 'User officer',
      });
      expect(body).not.toHaveProperty('storageKey');
      expect(JSON.stringify(res.body)).not.toContain('documents/2026/');

      const row = await prisma.document.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(row.storageKey).toMatch(/^documents\/2026\/[0-9a-f-]{36}\.pdf$/);
      expect(row.mimeType).toBe('application/pdf');
      expect(
        fs.readFileSync(path.join(TEST_STORAGE_ROOT, row.storageKey)),
      ).toEqual(PDF);
    });

    it('derives the year just before the Vientiane boundary as the old year', async () => {
      const body = await createDoc({ effectiveDate: '2025-12-31T16:59:59Z' });
      expect(body.publishedYear).toBe(2025);
      const row = await prisma.document.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(row.storageKey).toContain('documents/2025/');
    });

    it('defaults confidentiality to INTERNAL and ignores empty optional fields', async () => {
      const body = await createDoc({ summary: '', expiryDate: '', typeId: '' });
      expect(body).toMatchObject({
        confidentialityLevel: 'INTERNAL',
        summary: null,
        expiryDate: null,
        typeId: null,
      });
    });

    it('audits CREATE with the document details', async () => {
      const body = await createDoc();
      const [row] = await auditRows('CREATE', body.id);
      expect(row.adminId).not.toBeNull();
      expect(details(row)).toEqual({
        documentNumber: body.documentNumber,
        title: body.title,
        fileName: 'doc.pdf',
        fileSize: PDF.length,
      });
    });

    it('rejects a fake PDF (.pdf name, wrong magic) with 400 and writes nothing', async () => {
      await upload(
        {},
        { buffer: Buffer.from('not a pdf at all'), filename: 'fake.pdf' },
      ).expect(400);
      expect(storedFiles()).toHaveLength(0);
      expect(await prisma.document.count()).toBe(0);
    });

    it('rejects a missing file with 400', async () => {
      await upload({}, null).expect(400);
      expect(await prisma.document.count()).toBe(0);
    });

    it('rejects a file over 50 MB with 413 and a clear message', async () => {
      const big = Buffer.alloc(MAX_PDF_SIZE + 1024, 0x20);
      PDF.copy(big);
      const res = await upload({}, { buffer: big, filename: 'big.pdf' }).expect(
        413,
      );
      expect((res.body as { message: string }).message).toBe(
        'File exceeds 50 MB limit',
      );
      expect(storedFiles()).toHaveLength(0);
      expect(await prisma.document.count()).toBe(0);
    }, 60000);

    it('rejects an unexpected file field name and a second file with 400', async () => {
      await http()
        .post(DOCUMENTS)
        .set(auth(adminToken))
        .field('documentNumber', 'X/1')
        .attach('other', PDF, {
          filename: 'a.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);
      await http()
        .post(DOCUMENTS)
        .set(auth(adminToken))
        .attach('file', PDF, {
          filename: 'a.pdf',
          contentType: 'application/pdf',
        })
        .attach('file', PDF, {
          filename: 'b.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);
      expect(storedFiles()).toHaveLength(0);
    });

    it('validates fields', async () => {
      await upload({ documentNumber: '   ' }).expect(400);
      await upload({ documentNumber: 'x'.repeat(101) }).expect(400);
      await upload({ title: 'x'.repeat(501) }).expect(400);
      await upload({ summary: 'x'.repeat(10001) }).expect(400);
      await upload({ effectiveDate: 'not-a-date' }).expect(400);
      await upload({ effectiveDate: '2026-03-01T00:00:00' }).expect(400); // no zone
      await upload({ effectiveDate: '2026-02-30' }).expect(400); // impossible calendar date
      await upload({ effectiveDate: '2026-01-01T24:00Z' }).expect(400);
      await upload({ effectiveDate: '0000-01-01' }).expect(400);
      await upload({ effectiveDate: '9999-12-31T18:00:00Z' }).expect(400); // year 10000 in Vientiane
      await upload({ categoryId: 'abc' }).expect(400);
      await upload({ typeId: 'abc' }).expect(400);
      await upload({ confidentialityLevel: 'TOP' }).expect(400);
      await upload({ confidentialityLevel: 'CONFIDENTIAL' }).expect(400);
      await upload({ confidentialityLevel: 'SECRET' }).expect(400);
      await upload({ status: 'PUBLISHED' }).expect(400); // not a create field
      await upload({
        effectiveDate: '2026-03-01T00:00:00Z',
        expiryDate: '2026-02-28T00:00:00Z',
      }).expect(400);
      expect(storedFiles()).toHaveLength(0);
      expect(await prisma.document.count()).toBe(0);
    });

    it('rejects uploads exceeding multer field limits with 400', async () => {
      const extraFields: Record<string, string> = {};
      for (let i = 0; i < 21; i++) {
        extraFields[`extraField${i}`] = 'val';
      }
      await upload(extraFields).expect(400);
      expect(storedFiles()).toHaveLength(0);
      expect(await prisma.document.count()).toBe(0);

      await upload({ summary: 'a'.repeat(1024 * 1024 + 10) }).expect(400);
      expect(storedFiles()).toHaveLength(0);
      expect(await prisma.document.count()).toBe(0);
    });

    it('rejects unknown and inactive categories with 400', async () => {
      await upload({ categoryId: String(catInactive) }).expect(400);
      await upload({ categoryId: '99999' }).expect(400);
      expect(storedFiles()).toHaveLength(0);
    });

    it('rejects a type from another category, an inactive type and an unknown type', async () => {
      await upload({ typeId: String(typeB) }).expect(400);
      await upload({ typeId: String(typeAInactive) }).expect(400);
      await upload({ typeId: '99999' }).expect(400);
      expect(storedFiles()).toHaveLength(0);
      expect(await prisma.document.count()).toBe(0);
    });

    it('returns 409 for a duplicate documentNumber and cleans up the uploaded object', async () => {
      await createDoc({ documentNumber: 'DUP/EDL.HR' });
      const before = storedFiles().length;
      expect(before).toBe(1);
      await upload({ documentNumber: 'DUP/EDL.HR' }).expect(409);
      expect(storedFiles()).toHaveLength(before);
      expect(await prisma.document.count()).toBe(1);
    });
  });

  describe('list', () => {
    it('filters by category, year, status and confidentiality, with pagination meta', async () => {
      const a = await createDoc({
        title: 'A doc',
        effectiveDate: '2025-06-01T00:00:00Z',
      });
      await createDoc({
        title: 'B doc',
        categoryId: String(catB),
        confidentialityLevel: 'PUBLIC',
      });
      await createDoc({ title: 'C doc', confidentialityLevel: 'INTERNAL' });
      await prisma.document.update({
        where: { id: a.id },
        data: { status: DocumentStatus.PUBLISHED },
      });

      const list = async (qs: string) =>
        (
          await http()
            .get(`${DOCUMENTS}?${qs}`)
            .set(auth(officerToken))
            .expect(200)
        ).body as ListBody;

      expect((await list('')).meta).toEqual({
        total: 3,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
      expect((await list(`categoryId=${catB}`)).meta.total).toBe(1);
      expect((await list('publishedYear=2025')).data.map((d) => d.id)).toEqual([
        a.id,
      ]);
      expect((await list('status=PUBLISHED')).meta.total).toBe(1);
      expect((await list('status=DRAFT')).meta.total).toBe(2);
      expect((await list('confidentialityLevel=PUBLIC')).meta.total).toBe(1);
      expect((await list('confidentialityLevel=INTERNAL')).meta.total).toBe(2);

      const page = await list('limit=2&page=2&sortBy=title&sortOrder=asc');
      expect(page.meta).toEqual({ total: 3, page: 2, limit: 2, totalPages: 2 });
      expect(page.data).toHaveLength(1);
      expect(page.data[0].title).toBe('C doc');
      expect(page.data[0]).not.toHaveProperty('storageKey');
      expect(page.data[0].category).toMatchObject({ id: catA });
      expect(page.data[0].createdBy).toBeDefined();

      const filteredByType = await createDoc({ typeId: String(typeA) });
      expect((await list(`typeId=${typeA}`)).data.map((d) => d.id)).toEqual([
        filteredByType.id,
      ]);

      await http()
        .get(`${DOCUMENTS}?sortBy=storageKey`)
        .set(auth(officerToken))
        .expect(400);
      await http()
        .get(`${DOCUMENTS}?limit=101`)
        .set(auth(officerToken))
        .expect(400);
      await http()
        .get(`${DOCUMENTS}?status=NOPE`)
        .set(auth(officerToken))
        .expect(400);
      await http()
        .get(`${DOCUMENTS}?keyword=${'x'.repeat(201)}`)
        .set(auth(officerToken))
        .expect(400);
    });

    it('sorts by the requested field and direction (default createdAt desc)', async () => {
      const first = await createDoc({ effectiveDate: '2026-05-01T00:00:00Z' });
      const second = await createDoc({ effectiveDate: '2026-01-01T00:00:00Z' });
      const ids = async (qs: string) =>
        (
          (
            await http()
              .get(`${DOCUMENTS}?${qs}`)
              .set(auth(officerToken))
              .expect(200)
          ).body as ListBody
        ).data.map((d) => d.id);
      expect(await ids('')).toEqual([second.id, first.id]);
      expect(await ids('sortBy=effectiveDate&sortOrder=asc')).toEqual([
        second.id,
        first.id,
      ]);
      expect(await ids('sortBy=effectiveDate')).toEqual([first.id, second.id]);
    });

    it('searches Lao substrings, document numbers and English case-insensitively', async () => {
      const lao = await createDoc({
        title: `ເອກະສານ ${LAO_TITLE} ສະບັບປັບປຸງ`,
      });
      const num = await createDoc({ documentNumber: '0725/EDL.HR' });
      const eng = await createDoc({ summary: 'Annual Leave Policy for staff' });
      await createDoc({ title: 'Unrelated' });

      const search = async (keyword: string) =>
        (
          (
            await http()
              .get(DOCUMENTS)
              .query({ keyword })
              .set(auth(officerToken))
              .expect(200)
          ).body as ListBody
        ).data.map((d) => d.id);

      expect(await search('ຂໍ້ຕົກລົງ')).toEqual([lao.id]);
      expect(await search('EDL.HR')).toContain(num.id);
      expect(await search('0725/edl')).toEqual([num.id]);
      expect(await search('leave POLICY')).toEqual([eng.id]);
      expect(await search('  leave  ')).toEqual([eng.id]);
      expect(await search('no-such-text')).toEqual([]);
    });

    it('treats %, _ and backslash in the keyword literally', async () => {
      const pct = await createDoc({ title: 'Discount 50% off' });
      await createDoc({ title: 'Discount 5000 off' });
      const under = await createDoc({ title: 'snake_case title' });
      await createDoc({ title: 'snakeXcase title' });
      const slash = await createDoc({ title: 'path a\\b' });

      const search = async (keyword: string) =>
        (
          (
            await http()
              .get(DOCUMENTS)
              .query({ keyword })
              .set(auth(officerToken))
              .expect(200)
          ).body as ListBody
        ).data.map((d) => d.id);
      expect(await search('%')).toEqual([pct.id]);
      expect(await search('50%')).toEqual([pct.id]);
      expect(await search('_')).toEqual([under.id]);
      expect(await search('e_c')).toEqual([under.id]);
      expect(await search('\\')).toEqual([slash.id]);
    });

    it('excludes soft-deleted documents', async () => {
      const keep = await createDoc();
      const gone = await createDoc();
      await prisma.document.update({
        where: { id: gone.id },
        data: { deletedAt: new Date() },
      });
      const res = await http()
        .get(DOCUMENTS)
        .set(auth(officerToken))
        .expect(200);
      expect((res.body as ListBody).data.map((d) => d.id)).toEqual([keep.id]);
      expect((res.body as ListBody).meta.total).toBe(1);
    });
  });

  describe('get by id', () => {
    it('returns detail with relations and counts, never the storage key', async () => {
      const doc = await createDoc({ typeId: String(typeA) });
      const employee = await prisma.employee.create({
        data: { employeeId: 'EDL-0001', fullName: 'Emp One' },
      });
      await prisma.bookmark.create({
        data: { employeeId: employee.id, documentId: doc.id },
      });
      const res = await http()
        .get(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .expect(200);
      const body = data<DocBody>(res);
      expect(body).toMatchObject({
        id: doc.id,
        bookmarkCount: 1,
        notificationCount: 0,
        updatedBy: null,
      });
      expect(body.category).toBeDefined();
      expect(body.type).toMatchObject({ code: 'TYPE_A' });
      expect(body.createdBy).toBeDefined();
      expect(body).not.toHaveProperty('storageKey');
    });

    it('returns 404 for deleted or unknown ids and 400 for a non-UUID', async () => {
      const doc = await createDoc();
      await prisma.document.update({
        where: { id: doc.id },
        data: { deletedAt: new Date() },
      });
      await http()
        .get(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .expect(404);
      await http()
        .get(`${DOCUMENTS}/00000000-0000-4000-8000-0000000000ff`)
        .set(auth(officerToken))
        .expect(404);
      await http()
        .get(`${DOCUMENTS}/not-a-uuid`)
        .set(auth(officerToken))
        .expect(400);
    });
  });

  describe('update', () => {
    it('patches metadata, recomputes publishedYear and audits before/after', async () => {
      const doc = await createDoc({ effectiveDate: '2026-03-01T00:00:00Z' });
      const res = await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        adminToken,
        {
          title: 'New title',
          effectiveDate: '2024-12-31T17:00:00Z',
          typeId: String(typeA),
        },
        null,
      ).expect(200);
      const body = data<DocBody>(res);
      expect(body).toMatchObject({
        title: 'New title',
        publishedYear: 2025,
        typeId: typeA,
        updatedBy: { fullName: 'User root' },
      });
      expect(body.documentNumber).toBe(doc.documentNumber); // untouched

      const [row] = await auditRows('UPDATE', doc.id);
      expect(row.adminId).toBe(adminId);
      expect(details(row)).toMatchObject({
        before: { title: doc.title, publishedYear: 2026, typeId: null },
        after: { title: 'New title', publishedYear: 2025, typeId: typeA },
      });
      const stored = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(stored.updatedById).toBe(adminId);
    });

    it('clears expiryDate, summary and typeId with empty strings (multipart) and null (JSON)', async () => {
      const doc = await createDoc({
        summary: 'to clear',
        expiryDate: '2030-01-01',
        typeId: String(typeA),
      });
      const cleared = await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        adminToken,
        { expiryDate: '', summary: '', typeId: '' },
        null,
      ).expect(200);
      expect(data<DocBody>(cleared)).toMatchObject({
        expiryDate: null,
        summary: null,
        typeId: null,
      });

      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(adminToken))
        .send({ summary: 'again', expiryDate: '2031-01-01', typeId: typeA })
        .expect(200);
      const jsonCleared = await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(adminToken))
        .send({ summary: null, expiryDate: null, typeId: null })
        .expect(200);
      expect(data<DocBody>(jsonCleared)).toMatchObject({
        expiryDate: null,
        summary: null,
        typeId: null,
      });
    });

    it('replaces the file: new object stored, old deleted, new content streamed', async () => {
      const doc = await createDoc();
      const oldRow = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      const oldPath = path.join(TEST_STORAGE_ROOT, oldRow.storageKey);
      expect(fs.existsSync(oldPath)).toBe(true);

      const res = await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        officerToken,
        {},
        {
          buffer: PDF_2,
          filename: LAO_NAME,
        },
      ).expect(200);
      expect(data<DocBody>(res)).toMatchObject({
        fileName: LAO_NAME,
        fileSize: PDF_2.length,
      });
      expect(res.body).not.toHaveProperty('data.storageKey');

      const newRow = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(newRow.storageKey).not.toBe(oldRow.storageKey);
      expect(fs.existsSync(oldPath)).toBe(false);
      expect(storedFiles()).toHaveLength(1);

      const stream = await http()
        .get(`${DOCUMENTS}/${doc.id}/stream`)
        .set(auth(officerToken))
        .buffer(true)
        .parse(binaryParser)
        .expect(200);
      expect(stream.body).toEqual(PDF_2);

      const [row] = await auditRows('UPDATE', doc.id);
      expect(details(row)).toMatchObject({
        fileReplaced: true,
        oldFileName: 'doc.pdf',
        newFileName: LAO_NAME,
      });
    });

    it('keeps the old object and creates no new one when the replacement is not a PDF', async () => {
      const doc = await createDoc();
      await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        officerToken,
        {},
        {
          buffer: Buffer.from('junk'),
          filename: 'x.pdf',
        },
      ).expect(400);
      expect(storedFiles()).toHaveLength(1);
    });

    it('removes the new object when the update conflicts (duplicate number)', async () => {
      await createDoc({ documentNumber: 'TAKEN/1' });
      const doc = await createDoc();
      await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        officerToken,
        { documentNumber: 'TAKEN/1' },
        { buffer: PDF_2, filename: 'n.pdf' },
      ).expect(409);
      expect(storedFiles()).toHaveLength(2); // one per document, none leaked
      const row = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(
        fs.readFileSync(path.join(TEST_STORAGE_ROOT, row.storageKey)),
      ).toEqual(PDF);
    });

    it('is a no-op (no write, no audit) when nothing changes', async () => {
      const doc = await createDoc({ summary: 'same' });
      const before = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      const res = await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        officerToken,
        {
          title: doc.title,
          documentNumber: ` ${doc.documentNumber} `,
          summary: 'same',
          effectiveDate: doc.effectiveDate,
          categoryId: String(catA),
        },
        null,
      ).expect(200);
      expect(data<DocBody>(res).id).toBe(doc.id);
      const after = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(after.updatedAt).toEqual(before.updatedAt);
      expect(after.updatedById).toBeNull();
      expect(await auditRows('UPDATE')).toHaveLength(0);
    });

    it('rejects status and other non-updatable fields with 400', async () => {
      const doc = await createDoc();
      await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        officerToken,
        { status: 'PUBLISHED' },
        null,
      ).expect(400);
      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .send({ status: 'PUBLISHED' })
        .expect(400);
      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .send({ publishedYear: 1999 })
        .expect(400);
      expect(
        (await prisma.document.findUniqueOrThrow({ where: { id: doc.id } }))
          .status,
      ).toBe('DRAFT');
    });

    it('re-validates category/type pairing and date order on the resulting values', async () => {
      const doc = await createDoc({
        typeId: String(typeA),
        expiryDate: '2030-01-01',
      });
      const patch = (fields: Record<string, string>) =>
        multipart(
          'patch',
          `${DOCUMENTS}/${doc.id}`,
          officerToken,
          fields,
          null,
        );

      // Category changed but the old type still points at the old category.
      await patch({ categoryId: String(catB) }).expect(400);
      // Moving to another category while clearing the type is fine.
      await patch({ categoryId: String(catB), typeId: '' }).expect(200);
      // Type from a different category than the current one.
      await patch({ typeId: String(typeA) }).expect(400);
      await patch({ typeId: String(typeB) }).expect(200);
      await patch({ categoryId: String(catInactive), typeId: '' }).expect(400);
      await patch({ typeId: String(typeAInactive) }).expect(400);

      // expiryDate vs resulting effectiveDate.
      await patch({ effectiveDate: '2031-01-01T00:00:00Z' }).expect(400);
      await patch({ expiryDate: '2000-01-01' }).expect(400);
      await patch({
        effectiveDate: '2031-01-01T00:00:00Z',
        expiryDate: '',
      }).expect(200);

      // Date validation on PATCH (multipart and JSON)
      await patch({ effectiveDate: '2026-02-30' }).expect(400);
      await patch({ expiryDate: '2026-02-30' }).expect(400);
      await patch({ effectiveDate: '0000-01-01' }).expect(400);
      await patch({ effectiveDate: '9999-12-31T18:00:00Z' }).expect(400);

      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .send({ effectiveDate: '2026-02-30' })
        .expect(400);
      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .send({ expiryDate: '2026-02-30' })
        .expect(400);
    });

    it('returns 404 for deleted documents and 400 for a bad id', async () => {
      const doc = await createDoc();
      await prisma.document.update({
        where: { id: doc.id },
        data: { deletedAt: new Date() },
      });
      await multipart(
        'patch',
        `${DOCUMENTS}/${doc.id}`,
        officerToken,
        { title: 'x' },
        null,
      ).expect(404);
      await multipart(
        'patch',
        `${DOCUMENTS}/nope`,
        officerToken,
        { title: 'x' },
        null,
      ).expect(400);
    });
  });

  describe('delete', () => {
    it('soft-deletes, deletes the file and audits DELETE', async () => {
      const doc = await createDoc();
      const res = await http()
        .delete(`${DOCUMENTS}/${doc.id}`)
        .set(auth(adminToken))
        .expect(200);
      expect(res.body).toEqual({ success: true });

      await http()
        .get(`${DOCUMENTS}/${doc.id}`)
        .set(auth(adminToken))
        .expect(404);
      const list = await http()
        .get(DOCUMENTS)
        .set(auth(adminToken))
        .expect(200);
      expect((list.body as ListBody).data).toHaveLength(0);
      expect(storedFiles()).toHaveLength(0);

      const row = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(row.deletedAt).not.toBeNull();
      expect(row.updatedById).toBe(adminId);

      const [audit] = await auditRows('DELETE', doc.id);
      expect(audit.adminId).toBe(adminId);
      expect(details(audit)).toMatchObject({
        documentNumber: doc.documentNumber,
      });

      await http()
        .delete(`${DOCUMENTS}/${doc.id}`)
        .set(auth(adminToken))
        .expect(404);
      await http()
        .get(`${DOCUMENTS}/${doc.id}/stream`)
        .set(auth(adminToken))
        .expect(404);
      await http()
        .delete(`${DOCUMENTS}/nope`)
        .set(auth(adminToken))
        .expect(400);
    });
  });

  describe('stream', () => {
    const get = (id: string, range?: string) => {
      const req = http()
        .get(`${DOCUMENTS}/${id}/stream`)
        .set(auth(officerToken))
        .buffer(true)
        .parse(binaryParser);
      return range ? req.set('Range', range) : req;
    };

    it('streams the full PDF inline without a Range header', async () => {
      const doc = await createDoc({}, { buffer: PDF, filename: LAO_NAME });
      const res = await get(doc.id).expect(200);
      expect(res.body).toEqual(PDF);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-length']).toBe(String(PDF.length));
      expect(res.headers['accept-ranges']).toBe('bytes');
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-disposition']).toBe(
        `inline; filename*=UTF-8''${encodeURIComponent(LAO_NAME)}`,
      );
    });

    it('serves any status/confidentiality to admins (draft + internal)', async () => {
      const doc = await createDoc({ confidentialityLevel: 'INTERNAL' });
      expect(doc.status).toBe('DRAFT');
      await get(doc.id).expect(200);
    });

    it('answers ranges with 206 and 416 for unsatisfiable ones', async () => {
      const doc = await createDoc();
      const first = await get(doc.id, 'bytes=0-9').expect(206);
      expect(first.headers['content-range']).toBe(`bytes 0-9/${PDF.length}`);
      expect(first.headers['content-length']).toBe('10');
      expect(first.body).toEqual(PDF.subarray(0, 10));

      const open = await get(doc.id, 'bytes=5-').expect(206);
      expect(open.headers['content-range']).toBe(
        `bytes 5-${PDF.length - 1}/${PDF.length}`,
      );
      expect(open.body).toEqual(PDF.subarray(5));

      const suffix = await get(doc.id, 'bytes=-4').expect(206);
      expect(suffix.body).toEqual(PDF.subarray(PDF.length - 4));

      const bad = await get(doc.id, 'bytes=9999-').expect(416);
      expect(bad.headers['content-range']).toBe(`bytes */${PDF.length}`);
      await get(doc.id, 'nonsense').expect(416);
      await get(doc.id, 'bytes=0-1,3-4').expect(416);
    });

    it('returns a JSON 404 when the stored file is missing', async () => {
      const doc = await createDoc();
      const row = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      fs.rmSync(path.join(TEST_STORAGE_ROOT, row.storageKey));
      const res = await http()
        .get(`${DOCUMENTS}/${doc.id}/stream`)
        .set(auth(officerToken))
        .expect(404);
      expect(res.body).toMatchObject({ success: false, statusCode: 404 });
    });

    it('logs VIEW once per initial request only (no Range or start 0)', async () => {
      const doc = await createDoc();
      await get(doc.id).expect(200);
      await get(doc.id, 'bytes=0-9').expect(206);
      await get(doc.id, 'bytes=5-9').expect(206);
      await get(doc.id, 'bytes=9999-').expect(416);
      const rows = await auditRows('VIEW', doc.id);
      expect(rows).toHaveLength(2);
      expect(
        rows.every((r) => r.adminId !== null && r.employeeId === null),
      ).toBe(true);
    });
  });

  describe('stats', () => {
    it('returns zeroed totals and full category/level lists when empty', async () => {
      const res = await http().get(STATS).set(auth(officerToken)).expect(200);
      const stats = data<{
        totals: object;
        byCategory: { count: number }[];
        byYear: unknown[];
        byConfidentiality: { level: string; count: number }[];
        topViewed: unknown[];
        recentUploads: unknown[];
      }>(res);
      expect(stats.totals).toEqual({
        all: 0,
        draft: 0,
        published: 0,
        superseded: 0,
      });
      expect(stats.byCategory).toHaveLength(6);
      expect(stats.byYear).toEqual([]);
      expect(stats.byConfidentiality.map((l) => l.level)).toEqual([
        'PUBLIC',
        'INTERNAL',
      ]);
      expect(stats.topViewed).toEqual([]);
      expect(stats.recentUploads).toEqual([]);
    });

    it('counts non-deleted documents by status, category, year and level', async () => {
      const d1 = await createDoc({ effectiveDate: '2025-06-01T00:00:00Z' });
      const d2 = await createDoc({
        categoryId: String(catB),
        confidentialityLevel: 'PUBLIC',
      });
      const d3 = await createDoc({ confidentialityLevel: 'INTERNAL' });
      const d4 = await createDoc();
      const deleted = await createDoc();
      const d6 = await createDoc();
      await prisma.document.update({
        where: { id: d2.id },
        data: { status: 'PUBLISHED', viewCount: 10, downloadCount: 3 },
      });
      await prisma.document.update({
        where: { id: d3.id },
        data: { status: 'SUPERSEDED', viewCount: 7 },
      });
      await prisma.document.update({
        where: { id: d4.id },
        data: { viewCount: 20 },
      });
      await prisma.document.update({
        where: { id: deleted.id },
        data: { deletedAt: new Date(), viewCount: 999 },
      });
      await prisma.document.update({
        where: { id: d6.id },
        data: { viewCount: 1 },
      });
      await prisma.document.create({
        data: {
          documentNumber: 'OLD/1',
          title: 'Old one',
          storageKey: 'documents/2024/00000000-0000-4000-8000-000000000009.pdf',
          fileName: 'o.pdf',
          fileSize: 1,
          publishedYear: 2024,
          effectiveDate: new Date('2024-01-01T00:00:00Z'),
          categoryId: catA,
          createdById: adminId,
          viewCount: 2,
        },
      });

      const res = await http().get(STATS).set(auth(adminToken)).expect(200);
      const stats = data<{
        totals: Record<string, number>;
        byCategory: {
          categoryId: number;
          code: string;
          name: string;
          count: number;
        }[];
        byYear: { year: number; count: number }[];
        byConfidentiality: { level: string; count: number }[];
        topViewed: {
          id: string;
          viewCount: number;
          downloadCount: number;
          documentNumber: string;
          title: string;
        }[];
        recentUploads: {
          id: string;
          status: string;
          documentNumber: string;
          title: string;
          createdAt: string;
        }[];
      }>(res);

      expect(stats.totals).toEqual({
        all: 6,
        draft: 4,
        published: 1,
        superseded: 1,
      });
      const byCat = Object.fromEntries(
        stats.byCategory.map((c) => [c.categoryId, c.count]),
      );
      expect(byCat[catA]).toBe(5);
      expect(byCat[catB]).toBe(1);
      expect(stats.byCategory[0]).toMatchObject({
        categoryId: catA,
        code: expect.any(String) as string,
        name: expect.any(String) as string,
      });
      expect(stats.byYear).toEqual([
        { year: 2026, count: 4 },
        { year: 2025, count: 1 },
        { year: 2024, count: 1 },
      ]);
      const levels = Object.fromEntries(
        stats.byConfidentiality.map((l) => [l.level, l.count]),
      );
      expect(levels).toEqual({
        PUBLIC: 1,
        INTERNAL: 5,
      });

      expect(stats.topViewed.map((d) => d.viewCount)).toEqual([
        20, 10, 7, 2, 1,
      ]);
      expect(stats.topViewed[1]).toMatchObject({ id: d2.id, downloadCount: 3 });
      expect(stats.topViewed.map((d) => d.id)).not.toContain(deleted.id);
      expect(stats.topViewed[0]).toHaveProperty('documentNumber');
      expect(stats.topViewed[0]).toHaveProperty('title');

      expect(stats.recentUploads).toHaveLength(5);
      expect(stats.recentUploads.map((d) => d.id)).not.toContain(deleted.id);
      expect(stats.recentUploads.map((d) => d.id)).not.toContain(d1.id);
      expect(stats.recentUploads[0]).toMatchObject({
        status: expect.any(String) as string,
        createdAt: expect.any(String) as string,
      });
    });
  });
});

/** supertest parser that keeps binary bodies as Buffers. */
function binaryParser(
  res: NodeJS.ReadableStream,
  callback: (error: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (error: Error) => callback(error, Buffer.alloc(0)));
}
