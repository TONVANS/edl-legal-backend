import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import {
  AdminRole,
  ConfidentialityLevel,
  DocumentStatus,
} from '../src/generated/prisma/client';
import { AuditService } from '../src/modules/audit/audit.service';
import { DocumentPublishHook } from '../src/modules/documents/document-events';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const DOCUMENTS = '/api/v1/documents';
const TEST_STORAGE_ROOT = path.resolve('D:/EDMS/uploads-test');

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF',
);

interface DocBody {
  id: string;
  documentNumber: string;
  title: string;
  status: DocumentStatus;
  publishedYear: number;
  category: { id: number; code: string; name: string };
  updatedBy?: { id: string; fullName: string } | null;
}

function cleanTestStorage(): void {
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

describe('Documents Status Transitions (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let config: ConfigService;
  let officerId: string;
  let officerToken: string;
  let ipCounter = 0;
  let docCounter = 0;
  let catA: number;
  let catAName: string;

  const hookMock = {
    onPublished: jest.fn().mockResolvedValue(undefined),
  };

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.10.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const data = <T>(res: request.Response) => (res.body as { data: T }).data;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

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
      documentNumber: `${String(n).padStart(4, '0')}/STATUS.HR`,
      title: `Status Document ${n}`,
      effectiveDate: '2026-03-01T00:00:00Z',
      categoryId: String(catA),
      ...overrides,
    };
  }

  async function createDoc(
    fields: Record<string, string> = {},
  ): Promise<DocBody> {
    let req = http().post(DOCUMENTS).set(auth(officerToken));
    for (const [key, value] of Object.entries(validFields(fields))) {
      req = req.field(key, value);
    }
    req = req.attach('file', PDF, {
      filename: 'doc.pdf',
      contentType: 'application/pdf',
    });
    const res = await req.expect(201);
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
    ({ app, prisma, audit } = await createTestApp({
      overrideProviders: [{ token: DocumentPublishHook, useValue: hookMock }],
    }));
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
    hookMock.onPublished.mockClear();
    hookMock.onPublished.mockResolvedValue(undefined);

    const officer = await createAdmin('officer', AdminRole.OFFICER);
    officerId = officer.id;
    officerToken = await loginToken('officer');

    const categories = await prisma.documentCategory.findMany({
      orderBy: { id: 'asc' },
    });
    catA = categories[0].id;
    catAName = categories[0].name;
  });

  describe('publish', () => {
    it('publishes a DRAFT document: sets status, updatedBy, audits and calls hook', async () => {
      const doc = await createDoc();
      expect(doc.status).toBe('DRAFT');

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      const published = data<DocBody>(res);
      expect(published.id).toBe(doc.id);
      expect(published.status).toBe('PUBLISHED');
      expect(published.updatedBy?.id).toBe(officerId);

      const inDb = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(inDb.status).toBe(DocumentStatus.PUBLISHED);
      expect(inDb.updatedById).toBe(officerId);

      const rows = await auditRows('PUBLISH', doc.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].adminId).toBe(officerId);
      expect(details(rows[0])).toEqual({ from: 'DRAFT', to: 'PUBLISHED' });

      expect(hookMock.onPublished).toHaveBeenCalledTimes(1);
      expect(hookMock.onPublished).toHaveBeenCalledWith(
        {
          id: doc.id,
          documentNumber: doc.documentNumber,
          title: doc.title,
          publishedYear: doc.publishedYear,
          categoryName: catAName,
          confidentialityLevel: ConfidentialityLevel.INTERNAL,
        },
        officerId,
      );
    });

    it('returns 409 when publishing an already published document', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      expect(hookMock.onPublished).toHaveBeenCalledTimes(1);

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(409);

      expect((res.body as { message: string }).message).toBe(
        'Document is already published',
      );
      // Hook not called a second time
      expect(hookMock.onPublished).toHaveBeenCalledTimes(1);
    });

    it('re-publishes an ARCHIVED document: audit logs from ARCHIVED and hook is called again', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(200);

      expect(hookMock.onPublished).toHaveBeenCalledTimes(1);

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      expect(data<DocBody>(res).status).toBe('PUBLISHED');
      expect(hookMock.onPublished).toHaveBeenCalledTimes(2);

      const rows = await auditRows('PUBLISH', doc.id);
      expect(rows).toHaveLength(2);
      expect(details(rows[1])).toEqual({ from: 'ARCHIVED', to: 'PUBLISHED' });
    });

    it('returns 404 for deleted or nonexistent document', async () => {
      const doc = await createDoc();
      await http()
        .delete(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(404);

      await http()
        .post(`${DOCUMENTS}/00000000-0000-0000-0000-000000000000/publish`)
        .set(auth(officerToken))
        .expect(404);
    });

    it('returns 400 for non-UUID id', async () => {
      await http()
        .post(`${DOCUMENTS}/not-a-uuid/publish`)
        .set(auth(officerToken))
        .expect(400);
    });

    it('rejects employee token with 401', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(employeeToken()))
        .expect(401);
    });

    it('handles concurrent double publish atomically (one 200, one 409, hook called once)', async () => {
      const doc = await createDoc();
      const [r1, r2] = await Promise.all([
        http().post(`${DOCUMENTS}/${doc.id}/publish`).set(auth(officerToken)),
        http().post(`${DOCUMENTS}/${doc.id}/publish`).set(auth(officerToken)),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      expect(hookMock.onPublished).toHaveBeenCalledTimes(1);

      const inDb = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(inDb.status).toBe(DocumentStatus.PUBLISHED);
    });

    it('succeeds with 200 even if the publish hook rejects (never fails publish)', async () => {
      hookMock.onPublished.mockRejectedValueOnce(
        new Error('FCM broadcast failure'),
      );
      const doc = await createDoc();

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      expect(data<DocBody>(res).status).toBe('PUBLISHED');
      const inDb = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(inDb.status).toBe(DocumentStatus.PUBLISHED);
    });
  });

  describe('archive', () => {
    it('archives a PUBLISHED document: sets status, updatedBy, audits and returns 200', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(200);

      const archived = data<DocBody>(res);
      expect(archived.id).toBe(doc.id);
      expect(archived.status).toBe('ARCHIVED');
      expect(archived.updatedBy?.id).toBe(officerId);

      const inDb = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(inDb.status).toBe(DocumentStatus.ARCHIVED);
      expect(inDb.updatedById).toBe(officerId);

      const rows = await auditRows('ARCHIVE', doc.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].adminId).toBe(officerId);
      expect(details(rows[0])).toEqual({ from: 'PUBLISHED', to: 'ARCHIVED' });
    });

    it('returns 409 when archiving a DRAFT document', async () => {
      const doc = await createDoc();
      expect(doc.status).toBe('DRAFT');

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(409);

      expect((res.body as { message: string }).message).toBe(
        'Only published documents can be archived',
      );
    });

    it('returns 409 when archiving an already archived document', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(200);

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(409);

      expect((res.body as { message: string }).message).toBe(
        'Document is already archived',
      );
    });

    it('returns 404 for deleted or nonexistent document', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .delete(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(404);

      await http()
        .post(`${DOCUMENTS}/00000000-0000-0000-0000-000000000000/archive`)
        .set(auth(officerToken))
        .expect(404);
    });

    it('returns 400 for non-UUID id', async () => {
      await http()
        .post(`${DOCUMENTS}/not-a-uuid/archive`)
        .set(auth(officerToken))
        .expect(400);
    });

    it('rejects employee token with 401', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/archive`)
        .set(auth(employeeToken()))
        .expect(401);
    });
  });

  describe('status protection on update', () => {
    it('rejects status field in PATCH body with 400 and keeps DRAFT status', async () => {
      const doc = await createDoc();
      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .send({ status: 'PUBLISHED' })
        .expect(400);

      const inDb = await prisma.document.findUniqueOrThrow({
        where: { id: doc.id },
      });
      expect(inDb.status).toBe(DocumentStatus.DRAFT);
    });
  });
});
