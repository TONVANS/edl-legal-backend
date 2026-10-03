import * as fs from 'fs';
import * as path from 'path';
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
import { AuditAction } from '../src/modules/audit/audit-action';
import { AuditService } from '../src/modules/audit/audit.service';
import { FcmMessagingService } from '../src/modules/notifications/fcm-messaging.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const TEST_STORAGE_ROOT = path.resolve('D:/EDMS/uploads-test');
const MOBILE_DOCUMENTS = '/api/v1/mobile/documents';
const MOBILE_BOOKMARKS = '/api/v1/mobile/bookmarks';
const ADMIN_DOCUMENTS = '/api/v1/documents';
const ADMIN_PASSWORD = 'Str0ng!Passw0rd';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF',
);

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

describe('Mobile documents and bookmarks (e2e - TOR §2.3, §6.5)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let config: ConfigService;
  let officerToken: string;
  let catAId: number;
  let catBId: number;
  let docCounter = 0;
  let ipCounter = 0;

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.15.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const signEmployeeToken = (employeeId = 'EDL-0789') =>
    new JwtService().sign(
      {
        employeeId,
        fullName: 'Test Mobile Employee',
        department: 'HR',
        branch: 'HQ',
      },
      {
        secret: config.getOrThrow<string>('EDL_CORE_JWT_SECRET'),
        algorithm: 'HS256',
        issuer: config.getOrThrow<string>('EDL_CORE_JWT_ISSUER'),
        audience: config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms',
        expiresIn: 300,
      },
    );

  async function createAdmin(username: string, role: AdminRole) {
    return prisma.adminUser.create({
      data: {
        username,
        email: `${username}@example.com`,
        fullName: `User ${username}`,
        role,
        passwordHash: await argon2.hash(ADMIN_PASSWORD, {
          type: argon2.argon2id,
        }),
      },
    });
  }

  async function loginToken(username: string): Promise<string> {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ username, password: ADMIN_PASSWORD })
      .expect(200);
    return (res.body as { data: { accessToken: string } }).data.accessToken;
  }

  async function createDoc(
    fields: {
      confidentialityLevel?: ConfidentialityLevel;
      status?: DocumentStatus;
      categoryId?: number;
      title?: string;
      documentNumber?: string;
      effectiveDate?: string;
    } = {},
  ) {
    const n = ++docCounter;
    let req = http()
      .post(ADMIN_DOCUMENTS)
      .set(auth(officerToken))
      .field(
        'documentNumber',
        fields.documentNumber ?? `${String(n).padStart(4, '0')}/MOB.HR`,
      )
      .field('title', fields.title ?? `Mobile Regulation Document ${n}`)
      .field('effectiveDate', fields.effectiveDate ?? '2026-03-01T00:00:00Z')
      .field('categoryId', String(fields.categoryId ?? catAId))
      .field(
        'confidentialityLevel',
        fields.confidentialityLevel ?? ConfidentialityLevel.INTERNAL,
      );

    req = req.attach('file', PDF, {
      filename: 'doc.pdf',
      contentType: 'application/pdf',
    });

    const res = await req.expect(201);
    const doc = (res.body as { data: { id: string } }).data;

    if (fields.status === DocumentStatus.PUBLISHED) {
      await http()
        .post(`${ADMIN_DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);
    } else if (fields.status === DocumentStatus.ARCHIVED) {
      await http()
        .post(`${ADMIN_DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);
      await http()
        .post(`${ADMIN_DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(200);
    }

    return doc;
  }

  const mockMessaging = {
    send: jest.fn().mockResolvedValue('mock-fcm-id'),
    subscribeToTopic: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 }),
    unsubscribeFromTopic: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 }),
  };

  beforeAll(async () => {
    cleanTestStorage();
    ({ app, prisma, audit } = await createTestApp({
      overrideProviders: [
        {
          token: FcmMessagingService,
          useValue: mockMessaging,
        },
      ],
    }));
    config = app.get(ConfigService);
  });

  afterAll(async () => {
    await app.close();
    cleanTestStorage();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    cleanTestStorage();

    await createAdmin('officer', AdminRole.OFFICER);
    officerToken = await loginToken('officer');

    const categories = await prisma.documentCategory.findMany({
      orderBy: { id: 'asc' },
    });
    catAId = categories[0].id;
    catBId = categories[1].id;
  });

  describe('Visibility matrix (TOR §2.3, §6.5.1)', () => {
    it('returns 404 for DRAFT, ARCHIVED, CONFIDENTIAL, SECRET and deleted documents on all mobile routes', async () => {
      const empToken = signEmployeeToken();

      // 1. DRAFT document (status = DRAFT by default)
      const draftDoc = await createDoc({ status: DocumentStatus.DRAFT });
      // 2. ARCHIVED document
      const archivedDoc = await createDoc({ status: DocumentStatus.ARCHIVED });
      // 3. CONFIDENTIAL document (PUBLISHED)
      const confDoc = await createDoc({
        confidentialityLevel: ConfidentialityLevel.CONFIDENTIAL,
        status: DocumentStatus.PUBLISHED,
      });
      // 4. SECRET document (PUBLISHED)
      const secretDoc = await createDoc({
        confidentialityLevel: ConfidentialityLevel.SECRET,
        status: DocumentStatus.PUBLISHED,
      });
      // 5. Soft-deleted document (PUBLISHED, but deletedAt set)
      const deletedDoc = await createDoc({ status: DocumentStatus.PUBLISHED });
      await http()
        .delete(`${ADMIN_DOCUMENTS}/${deletedDoc.id}`)
        .set(auth(officerToken))
        .expect(200);

      const hiddenIds = [
        draftDoc.id,
        archivedDoc.id,
        confDoc.id,
        secretDoc.id,
        deletedDoc.id,
      ];

      for (const id of hiddenIds) {
        // Detail -> 404
        await http()
          .get(`${MOBILE_DOCUMENTS}/${id}`)
          .set(auth(empToken))
          .expect(404);

        // Stream -> 404
        await http()
          .get(`${MOBILE_DOCUMENTS}/${id}/stream`)
          .set(auth(empToken))
          .expect(404);

        // Download -> 404
        await http()
          .get(`${MOBILE_DOCUMENTS}/${id}/download`)
          .set(auth(empToken))
          .expect(404);

        // Bookmark add -> 404
        await http()
          .post(`${MOBILE_BOOKMARKS}/${id}`)
          .set(auth(empToken))
          .expect(404);
      }

      // None of the hidden documents should appear in mobile search/list
      const listRes = await http()
        .get(MOBILE_DOCUMENTS)
        .set(auth(empToken))
        .expect(200);

      const items = (listRes.body as { data: { id: string }[] }).data;
      expect(items).toHaveLength(0);

      // A keyword matching the hidden documents' titles must not bypass visibility
      const searchRes = await http()
        .get(MOBILE_DOCUMENTS)
        .query({ keyword: 'Mobile Regulation' })
        .set(auth(empToken))
        .expect(200);

      const searchBody = searchRes.body as {
        data: { id: string }[];
        meta: { total: number };
      };
      expect(searchBody.data).toHaveLength(0);
      expect(searchBody.meta.total).toBe(0);
    });
  });

  describe('Search and listing (GET /api/v1/mobile/documents)', () => {
    it('lists published documents with search filters and never leaks storageKey', async () => {
      const empToken = signEmployeeToken();

      // Create 2 visible documents
      await createDoc({
        title: 'Lao Labor Law Regulation ຂໍ້ກຳນົດແຮງງານ',
        documentNumber: '1111/LABOR.HR',
        status: DocumentStatus.PUBLISHED,
        categoryId: catAId,
      });
      await createDoc({
        title: 'Safety Guidelines ຂໍ້ແນະນຳຄວາມປອດໄພ',
        documentNumber: '2222/SAFETY.HR',
        status: DocumentStatus.PUBLISHED,
        categoryId: catBId,
      });

      // 1. General list
      const res1 = await http()
        .get(MOBILE_DOCUMENTS)
        .set(auth(empToken))
        .expect(200);

      const body1 = res1.body as {
        success: boolean;
        data: Record<string, unknown>[];
        meta: { total: number };
      };
      expect(body1.success).toBe(true);
      expect(body1.meta.total).toBe(2);
      expect(body1.data[0].storageKey).toBeUndefined();
      expect(body1.data[0].isBookmarked).toBe(false);

      // 2. Keyword filter
      const res2 = await http()
        .get(`${MOBILE_DOCUMENTS}?keyword=Safety`)
        .set(auth(empToken))
        .expect(200);

      const body2 = res2.body as { data: { title: string }[] };
      expect(body2.data).toHaveLength(1);
      expect(body2.data[0].title).toContain('Safety');

      // 3. Category filter
      const res3 = await http()
        .get(`${MOBILE_DOCUMENTS}?categoryId=${catAId}`)
        .set(auth(empToken))
        .expect(200);

      const body3 = res3.body as { data: { documentNumber: string }[] };
      expect(body3.data).toHaveLength(1);
      expect(body3.data[0].documentNumber).toBe('1111/LABOR.HR');
    });
  });

  describe('Detail, view counters and audit (GET /api/v1/mobile/documents/:id)', () => {
    it('increments viewCount, records VIEW audit log and returns isBookmarked', async () => {
      const empToken = signEmployeeToken('EDL-VIEWER');
      const doc = await createDoc({ status: DocumentStatus.PUBLISHED });

      const res = await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}`)
        .set(auth(empToken))
        .set('User-Agent', 'EDL-Mobile-Test/1.0')
        .expect(200);

      const body = res.body as {
        data: {
          id: string;
          viewCount: number;
          isBookmarked: boolean;
          storageKey?: string;
        };
      };
      expect(body.data.id).toBe(doc.id);
      expect(body.data.viewCount).toBe(1);
      expect(body.data.isBookmarked).toBe(false);
      expect(body.data.storageKey).toBeUndefined();

      // Verify DB viewCount
      const dbDoc = await prisma.document.findUnique({
        where: { id: doc.id },
      });
      expect(dbDoc?.viewCount).toBe(1);

      // Verify Audit Log
      await audit.flush();
      const logs = await prisma.documentLog.findMany({
        where: { documentId: doc.id, action: AuditAction.VIEW },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0].adminId).toBeNull();
      expect(logs[0].employeeId).toBeDefined();
    });
  });

  function binaryParser(
    res: NodeJS.ReadableStream,
    callback: (error: Error | null, body: Buffer) => void,
  ): void {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
    res.on('error', (error: Error) => callback(error, Buffer.alloc(0)));
  }

  async function auditRows(action: string, documentId?: string) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await audit.flush();
    return prisma.documentLog.findMany({
      where: { action, ...(documentId && { documentId }) },
      orderBy: { id: 'asc' },
    });
  }

  describe('Byte-range streaming (GET /api/v1/mobile/documents/:id/stream)', () => {
    it('serves full PDF stream with 200, Range with 206, and audits STREAM on initial chunk only', async () => {
      const empToken = signEmployeeToken('EDL-STREAMER');
      const doc = await createDoc({ status: DocumentStatus.PUBLISHED });

      // 1. Initial request (full stream / no Range header) -> 200 & logs STREAM
      const res1 = await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}/stream`)
        .set(auth(empToken))
        .buffer(true)
        .parse(binaryParser)
        .expect(200);

      expect(res1.headers['content-type']).toBe('application/pdf');
      expect(res1.headers['accept-ranges']).toBe('bytes');
      expect(res1.headers['content-disposition']).toContain('inline');

      const logs1 = await auditRows(AuditAction.STREAM, doc.id);
      expect(logs1).toHaveLength(1);
      expect(logs1[0].adminId).toBeNull();

      // 2. Initial range request (bytes=0-10) -> 206 & logs STREAM
      await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}/stream`)
        .set(auth(empToken))
        .set('Range', 'bytes=0-10')
        .buffer(true)
        .parse(binaryParser)
        .expect(206);

      const logs2 = await auditRows(AuditAction.STREAM, doc.id);
      expect(logs2).toHaveLength(2);

      // 3. Subsequent chunk request (bytes=20-40) -> 206 & DOES NOT log additional STREAM
      const res3 = await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}/stream`)
        .set(auth(empToken))
        .set('Range', 'bytes=20-40')
        .buffer(true)
        .parse(binaryParser)
        .expect(206);

      expect(res3.headers['content-range']).toContain('bytes 20-40/');

      const logs3 = await auditRows(AuditAction.STREAM, doc.id);
      expect(logs3).toHaveLength(2); // Still 2!

      // 4. Unsatisfiable range -> 416
      await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}/stream`)
        .set(auth(empToken))
        .set('Range', 'bytes=99999-99999')
        .expect(416);
    });
  });

  describe('Download (GET /api/v1/mobile/documents/:id/download)', () => {
    it('serves attachment stream, increments downloadCount, and logs DOWNLOAD audit', async () => {
      const empToken = signEmployeeToken('EDL-DOWNLOADER');
      const doc = await createDoc({ status: DocumentStatus.PUBLISHED });

      const res = await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}/download`)
        .set(auth(empToken))
        .buffer(true)
        .parse(binaryParser)
        .expect(200);

      expect(res.headers['content-disposition']).toContain('attachment');
      expect(res.headers['content-type']).toBe('application/pdf');

      // Verify DOWNLOAD audit log
      const logs = await auditRows(AuditAction.DOWNLOAD, doc.id);
      expect(logs).toHaveLength(1);
      expect(logs[0].adminId).toBeNull();
      expect(logs[0].employeeId).toBeDefined();

      // Verify downloadCount increment
      const dbDoc = await prisma.document.findUnique({
        where: { id: doc.id },
      });
      expect(dbDoc?.downloadCount).toBe(1);
    });
  });

  describe('Bookmarks flow (TOR §2.3, §6.5.2)', () => {
    it('adds bookmark, lists it, removes on archive, restores on publish, and deletes idempotently', async () => {
      const empToken = signEmployeeToken('EDL-BOOKMARKER');
      const doc = await createDoc({ status: DocumentStatus.PUBLISHED });

      // 1. Initial bookmarks list is empty
      const listBefore = await http()
        .get(MOBILE_BOOKMARKS)
        .set(auth(empToken))
        .expect(200);
      expect((listBefore.body as { data: unknown[] }).data).toHaveLength(0);

      // 2. Add bookmark (idempotent 200)
      const addRes = await http()
        .post(`${MOBILE_BOOKMARKS}/${doc.id}`)
        .set(auth(empToken))
        .expect(200);
      expect((addRes.body as { success: boolean }).success).toBe(true);

      // Repeated add succeeds
      await http()
        .post(`${MOBILE_BOOKMARKS}/${doc.id}`)
        .set(auth(empToken))
        .expect(200);

      // 3. Document detail reflects isBookmarked: true
      const detailRes = await http()
        .get(`${MOBILE_DOCUMENTS}/${doc.id}`)
        .set(auth(empToken))
        .expect(200);
      expect(
        (detailRes.body as { data: { isBookmarked: boolean } }).data
          .isBookmarked,
      ).toBe(true);

      // 4. List bookmarks returns the document
      const listRes = await http()
        .get(MOBILE_BOOKMARKS)
        .set(auth(empToken))
        .expect(200);
      const bookmarks = (
        listRes.body as { data: { id: string; isBookmarked: boolean }[] }
      ).data;
      expect(bookmarks).toHaveLength(1);
      expect(bookmarks[0].id).toBe(doc.id);
      expect(bookmarks[0].isBookmarked).toBe(true);

      // 5. Offline Revalidation Rule: Archive the document -> it disappears from bookmark list!
      await http()
        .post(`${ADMIN_DOCUMENTS}/${doc.id}/archive`)
        .set(auth(officerToken))
        .expect(200);

      const listArchived = await http()
        .get(MOBILE_BOOKMARKS)
        .set(auth(empToken))
        .expect(200);
      expect((listArchived.body as { data: unknown[] }).data).toHaveLength(0);

      // 6. Re-publish the document -> it reappears in bookmark list
      await http()
        .post(`${ADMIN_DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      const listRestored = await http()
        .get(MOBILE_BOOKMARKS)
        .set(auth(empToken))
        .expect(200);
      expect((listRestored.body as { data: unknown[] }).data).toHaveLength(1);

      // 7. Delete bookmark (idempotent 200)
      const delRes = await http()
        .delete(`${MOBILE_BOOKMARKS}/${doc.id}`)
        .set(auth(empToken))
        .expect(200);
      expect((delRes.body as { success: boolean }).success).toBe(true);

      // Repeated delete succeeds
      await http()
        .delete(`${MOBILE_BOOKMARKS}/${doc.id}`)
        .set(auth(empToken))
        .expect(200);

      // 8. Bookmark list is now empty again
      const listAfter = await http()
        .get(MOBILE_BOOKMARKS)
        .set(auth(empToken))
        .expect(200);
      expect((listAfter.body as { data: unknown[] }).data).toHaveLength(0);
    });
  });

  describe('Security and Token isolation', () => {
    it('rejects admin tokens with 401 across all mobile endpoints', async () => {
      await http().get(MOBILE_DOCUMENTS).set(auth(officerToken)).expect(401);
      await http().get(MOBILE_BOOKMARKS).set(auth(officerToken)).expect(401);
      await http()
        .get(`${MOBILE_DOCUMENTS}/d3b07384-d113-4944-9c8e-aa1234567890`)
        .set(auth(officerToken))
        .expect(401);
    });

    it('rejects unauthenticated requests with 401', async () => {
      await http().get(MOBILE_DOCUMENTS).expect(401);
      await http().get(MOBILE_BOOKMARKS).expect(401);
    });

    it('rejects non-UUID parameter with 400', async () => {
      const empToken = signEmployeeToken();
      await http()
        .get(`${MOBILE_DOCUMENTS}/not-a-valid-uuid`)
        .set(auth(empToken))
        .expect(400);

      await http()
        .post(`${MOBILE_BOOKMARKS}/not-a-valid-uuid`)
        .set(auth(empToken))
        .expect(400);
    });
  });
});
