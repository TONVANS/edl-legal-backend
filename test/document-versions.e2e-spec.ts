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
import { FcmMessagingService } from '../src/modules/notifications/fcm-messaging.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const DOCUMENTS = '/api/v1/documents';
const MOBILE_DOCUMENTS = '/api/v1/mobile/documents';
const MOBILE_BOOKMARKS = '/api/v1/mobile/bookmarks';
const MOBILE_CATEGORIES = '/api/v1/mobile/categories';
const TEST_STORAGE_ROOT = path.resolve('D:/EDMS/uploads-test');

const PDF_V1 = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% version one\n%%EOF',
);
const PDF_V2 = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% version two\n%%EOF',
);

interface DocBody {
  id: string;
  documentNumber: string;
  title: string;
  summary: string | null;
  status: DocumentStatus;
  seriesId: string;
  versionNo: number;
  changeSummary: string | null;
  confidentialityLevel: ConfidentialityLevel;
  category: { id: number };
  expiryDate: string | null;
}

interface VersionItem {
  id: string;
  documentNumber: string;
  versionNo: number;
  status: DocumentStatus;
  changeSummary: string | null;
}

interface PushMessage {
  topic: string;
  notification: { title: string; body: string };
  data: Record<string, string>;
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

describe('Document versioning (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let config: ConfigService;
  let officerToken: string;
  let ipCounter = 0;
  let docCounter = 0;
  let catA: number;
  let catB: number;

  const mockMessaging = {
    send: jest.fn().mockResolvedValue('mock-msg-id'),
    subscribeToTopic: jest.fn().mockResolvedValue({ successCount: 1 }),
    unsubscribeFromTopic: jest.fn().mockResolvedValue({ successCount: 1 }),
  };

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.20.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const data = <T>(res: request.Response) => (res.body as { data: T }).data;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const pushes = () =>
    mockMessaging.send.mock.calls.map(([message]) => message as PushMessage);

  async function loginOfficer(): Promise<string> {
    await prisma.adminUser.create({
      data: {
        username: 'officer',
        email: 'officer@example.com',
        fullName: 'Officer',
        role: AdminRole.OFFICER,
        passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
      },
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ username: 'officer', password: PASSWORD })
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

  const nextNumber = () =>
    `${String(++docCounter).padStart(4, '0')}/VERSION.HR`;

  function multipart(
    url: string,
    fields: Record<string, string>,
    file: Buffer | null = PDF_V1,
  ) {
    let req = http().post(url).set(auth(officerToken));
    for (const [key, value] of Object.entries(fields)) {
      req = req.field(key, value);
    }
    if (file) {
      req = req.attach('file', file, {
        filename: 'doc.pdf',
        contentType: 'application/pdf',
      });
    }
    return req;
  }

  async function createDoc(fields: Record<string, string> = {}) {
    const res = await multipart(DOCUMENTS, {
      documentNumber: nextNumber(),
      title: 'Employee Discipline Regulation',
      summary: 'Original summary',
      effectiveDate: '2025-01-01',
      expiryDate: '2025-12-31',
      categoryId: String(catA),
      confidentialityLevel: ConfidentialityLevel.PUBLIC,
      ...fields,
    }).expect(201);
    return data<DocBody>(res);
  }

  function createRevision(
    sourceId: string,
    fields: Record<string, string> = {},
    file: Buffer | null = PDF_V2,
  ) {
    return multipart(
      `${DOCUMENTS}/${sourceId}/revisions`,
      {
        documentNumber: nextNumber(),
        effectiveDate: '2026-01-01',
        ...fields,
      },
      file,
    );
  }

  const publish = (id: string) =>
    http().post(`${DOCUMENTS}/${id}/publish`).set(auth(officerToken));

  async function publishedDoc(fields: Record<string, string> = {}) {
    const doc = await createDoc(fields);
    await publish(doc.id).expect(200);
    return doc;
  }

  /** v1 published, then v2 created from it and published (v1 superseded). */
  async function publishedSeries(v2Fields: Record<string, string> = {}) {
    const v1 = await publishedDoc();
    const v2 = data<DocBody>(await createRevision(v1.id, v2Fields).expect(201));
    await publish(v2.id).expect(200);
    return { v1, v2 };
  }

  async function statusOf(id: string) {
    const row = await prisma.document.findUniqueOrThrow({ where: { id } });
    return row.status;
  }

  async function auditRows(action: string, documentId: string) {
    await audit.flush();
    return prisma.documentLog.findMany({
      where: { action, documentId },
      orderBy: { id: 'asc' },
    });
  }

  const storedFile = async (id: string) => {
    const row = await prisma.document.findUniqueOrThrow({ where: { id } });
    return path.join(TEST_STORAGE_ROOT, row.storageKey);
  };

  beforeAll(async () => {
    cleanTestStorage();
    ({ app, prisma, audit } = await createTestApp({
      overrideProviders: [
        { token: FcmMessagingService, useValue: mockMessaging },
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
    mockMessaging.send.mockClear();
    officerToken = await loginOfficer();
    const categories = await prisma.documentCategory.findMany({
      orderBy: { id: 'asc' },
    });
    catA = categories[0].id;
    catB = categories[1].id;
  });

  describe('new documents', () => {
    it('start as version 1 of their own series', async () => {
      const doc = await createDoc();

      expect(doc).toMatchObject({
        seriesId: doc.id,
        versionNo: 1,
        changeSummary: null,
      });
    });
  });

  describe('POST /documents/:id/revisions', () => {
    it('creates a DRAFT next version that copies the source metadata', async () => {
      const v1 = await publishedDoc({
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
      });

      const res = await createRevision(v1.id, {
        changeSummary: 'ມາດຕາ 12: 3 ວັນ → 5 ວັນ',
      }).expect(201);
      const v2 = data<DocBody>(res);

      expect(v2).toMatchObject({
        status: DocumentStatus.DRAFT,
        seriesId: v1.id,
        versionNo: 2,
        title: v1.title,
        summary: 'Original summary',
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
        category: { id: catA },
        expiryDate: null,
        changeSummary: 'ມາດຕາ 12: 3 ວັນ → 5 ວັນ',
      });
      expect(v2.documentNumber).not.toBe(v1.documentNumber);
      expect(await statusOf(v1.id)).toBe(DocumentStatus.PUBLISHED);

      const [row] = await auditRows('CREATE', v2.id);
      expect(JSON.parse(row.details ?? '{}')).toMatchObject({
        revisionOf: v1.id,
        versionNo: 2,
      });
    });

    it('lets the officer override copied fields', async () => {
      const v1 = await publishedDoc();

      const res = await createRevision(v1.id, {
        title: 'Employee Discipline Regulation (2026)',
        categoryId: String(catB),
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
      }).expect(201);

      expect(data<DocBody>(res)).toMatchObject({
        title: 'Employee Discipline Regulation (2026)',
        category: { id: catB },
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
      });
    });

    it('requires a new document number, an effective date and a PDF', async () => {
      const v1 = await publishedDoc();

      await createRevision(v1.id, {
        documentNumber: v1.documentNumber,
      }).expect(409);
      await multipart(
        `${DOCUMENTS}/${v1.id}/revisions`,
        { documentNumber: nextNumber() },
        PDF_V2,
      ).expect(400);
      await createRevision(v1.id, {}, null).expect(400);
    });

    it('only revises the version in force, one draft revision at a time', async () => {
      const draft = await createDoc();
      await createRevision(draft.id).expect(409);

      const { v1, v2 } = await publishedSeries();
      await createRevision(v1.id).expect(409); // superseded

      const v3 = data<DocBody>(await createRevision(v2.id).expect(201));
      expect(v3.versionNo).toBe(3);
      await createRevision(v2.id).expect(409); // v3 draft pending
    });

    it('returns 404 for an unknown or deleted source', async () => {
      const doc = await publishedDoc();
      await http()
        .delete(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .expect(200);

      await createRevision(doc.id).expect(404);
      await createRevision('9a1e2c4f-7b3d-4e5f-8a9b-0c1d2e3f4a5b').expect(404);
    });

    it('does not reuse the version number of a deleted draft revision', async () => {
      const v1 = await publishedDoc();
      const abandoned = data<DocBody>(await createRevision(v1.id).expect(201));
      await http()
        .delete(`${DOCUMENTS}/${abandoned.id}`)
        .set(auth(officerToken))
        .expect(200);

      const next = data<DocBody>(await createRevision(v1.id).expect(201));
      expect(next.versionNo).toBe(3);
    });
  });

  describe('publishing a revision', () => {
    it('supersedes the previous version and keeps its PDF', async () => {
      const { v1, v2 } = await publishedSeries();

      expect(await statusOf(v2.id)).toBe(DocumentStatus.PUBLISHED);
      expect(await statusOf(v1.id)).toBe(DocumentStatus.SUPERSEDED);
      expect(fs.existsSync(await storedFile(v1.id))).toBe(true);

      const [row] = await auditRows('SUPERSEDE', v1.id);
      expect(JSON.parse(row.details ?? '{}')).toEqual({
        from: DocumentStatus.PUBLISHED,
        to: DocumentStatus.SUPERSEDED,
        supersededBy: v2.id,
      });

      const preview = await http()
        .get(`${DOCUMENTS}/${v1.id}/stream`)
        .set(auth(officerToken))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(preview.body).toEqual(PDF_V1);
    });

    it('supersedes along a chain of revisions', async () => {
      const { v1, v2 } = await publishedSeries();
      const v3 = data<DocBody>(await createRevision(v2.id).expect(201));
      await publish(v3.id).expect(200);

      expect(await statusOf(v1.id)).toBe(DocumentStatus.SUPERSEDED);
      expect(await statusOf(v2.id)).toBe(DocumentStatus.SUPERSEDED);
      expect(await statusOf(v3.id)).toBe(DocumentStatus.PUBLISHED);
    });

    it('can restore a superseded version once the newer one is deleted', async () => {
      const { v1, v2 } = await publishedSeries();

      await publish(v1.id).expect(409); // v2 is in force
      await http()
        .delete(`${DOCUMENTS}/${v2.id}`)
        .set(auth(officerToken))
        .expect(200);
      await publish(v1.id).expect(200);

      expect(await statusOf(v1.id)).toBe(DocumentStatus.PUBLISHED);
    });
  });

  describe('GET /documents/:id/versions', () => {
    it('lists every non-deleted version of the series, newest first', async () => {
      const { v1, v2 } = await publishedSeries();
      const v3 = data<DocBody>(await createRevision(v2.id).expect(201));

      for (const id of [v1.id, v3.id]) {
        const res = await http()
          .get(`${DOCUMENTS}/${id}/versions`)
          .set(auth(officerToken))
          .expect(200);
        expect(
          data<VersionItem[]>(res).map((v) => [v.versionNo, v.status]),
        ).toEqual([
          [3, DocumentStatus.DRAFT],
          [2, DocumentStatus.PUBLISHED],
          [1, DocumentStatus.SUPERSEDED],
        ]);
      }
    });
  });

  describe('PATCH /documents/:id', () => {
    it('refuses to replace the PDF of a document that has been published', async () => {
      const doc = await publishedDoc();
      const before = await storedFile(doc.id);

      await http()
        .patch(`${DOCUMENTS}/${doc.id}`)
        .set(auth(officerToken))
        .attach('file', PDF_V2, {
          filename: 'doc.pdf',
          contentType: 'application/pdf',
        })
        .expect(409);

      expect(await storedFile(doc.id)).toBe(before);
      expect(fs.existsSync(before)).toBe(true);
    });

    it('still corrects metadata and the change summary of a published document', async () => {
      const { v2 } = await publishedSeries();

      const res = await http()
        .patch(`${DOCUMENTS}/${v2.id}`)
        .set(auth(officerToken))
        .field('title', 'Corrected title')
        .field('changeSummary', 'ປັບປຸງມາດຕາ 4')
        .expect(200);

      expect(data<DocBody>(res)).toMatchObject({
        title: 'Corrected title',
        changeSummary: 'ປັບປຸງມາດຕາ 4',
      });
    });
  });

  describe('push notifications', () => {
    it('announces a first version as a new document', async () => {
      const doc = await publishedDoc();

      expect(pushes()).toHaveLength(1);
      expect(pushes()[0]).toMatchObject({
        topic: 'all_employees',
        notification: {
          title: `ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: ${doc.documentNumber}`,
          body: doc.title,
        },
        data: { documentId: doc.id, type: 'NEW' },
      });
    });

    it('announces a revision with the version it replaces', async () => {
      const { v1, v2 } = await publishedSeries();

      expect(pushes()).toHaveLength(2);
      expect(pushes()[1]).toMatchObject({
        notification: {
          title: `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: ${v2.documentNumber}`,
          body: `${v2.title} (ແທນສະບັບ ${v1.documentNumber})`,
        },
        data: {
          documentId: v2.id,
          docNumber: v2.documentNumber,
          type: 'REVISION',
          previousDocumentId: v1.id,
          previousDocNumber: v1.documentNumber,
          route: '/documents/detail',
        },
      });
    });

    it('never names an internal previous version', async () => {
      const v1 = await publishedDoc({
        confidentialityLevel: ConfidentialityLevel.INTERNAL,
      });
      const v2 = data<DocBody>(
        await createRevision(v1.id, {
          confidentialityLevel: ConfidentialityLevel.PUBLIC,
        }).expect(201),
      );
      await publish(v2.id).expect(200);

      expect(pushes()).toHaveLength(1);
      const [message] = pushes();
      expect(message.notification).toEqual({
        title: `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: ${v2.documentNumber}`,
        body: v2.title,
      });
      expect(message.data.type).toBe('REVISION');
      expect(message.data).not.toHaveProperty('previousDocumentId');
      expect(JSON.stringify(message)).not.toContain(v1.documentNumber);
    });

    it('does not re-announce a document that is published again', async () => {
      const { v1, v2 } = await publishedSeries();
      mockMessaging.send.mockClear();

      await http()
        .delete(`${DOCUMENTS}/${v2.id}`)
        .set(auth(officerToken))
        .expect(200);
      await publish(v1.id).expect(200); // SUPERSEDED -> PUBLISHED

      expect(mockMessaging.send).not.toHaveBeenCalled();
    });

    it('uses the revision format for a manual re-send', async () => {
      const { v1, v2 } = await publishedSeries();
      mockMessaging.send.mockClear();

      await http()
        .post('/api/v1/notifications/send')
        .set(auth(officerToken))
        .send({ documentId: v2.id })
        .expect(201);

      expect(pushes()[0]).toMatchObject({
        notification: {
          title: `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: ${v2.documentNumber}`,
        },
        data: { type: 'REVISION', previousDocumentId: v1.id },
      });
    });
  });

  describe('mobile', () => {
    it('lists only versions in force unless superseded ones are requested', async () => {
      const { v1, v2 } = await publishedSeries();
      const token = employeeToken();

      const current = await http()
        .get(MOBILE_DOCUMENTS)
        .set(auth(token))
        .expect(200);
      expect(
        data<{ id: string; status: string }[]>(current).map((d) => [
          d.id,
          d.status,
        ]),
      ).toEqual([[v2.id, DocumentStatus.PUBLISHED]]);

      const all = await http()
        .get(MOBILE_DOCUMENTS)
        .query({ includeSuperseded: 'true' })
        .set(auth(token))
        .expect(200);
      expect(data<{ id: string }[]>(all).map((d) => d.id)).toEqual([
        v2.id,
        v1.id,
      ]);
    });

    it('opens a superseded version and points to the version in force', async () => {
      const { v1, v2 } = await publishedSeries({
        changeSummary: 'ສະບັບປີ 2026',
      });
      const token = employeeToken();

      const old = await http()
        .get(`${MOBILE_DOCUMENTS}/${v1.id}`)
        .set(auth(token))
        .expect(200);
      expect(data(old)).toMatchObject({
        status: DocumentStatus.SUPERSEDED,
        versionNo: 1,
        currentVersion: {
          id: v2.id,
          documentNumber: v2.documentNumber,
          versionNo: 2,
        },
      });

      const latest = await http()
        .get(`${MOBILE_DOCUMENTS}/${v2.id}`)
        .set(auth(token))
        .expect(200);
      expect(data(latest)).toMatchObject({
        status: DocumentStatus.PUBLISHED,
        versionNo: 2,
        changeSummary: 'ສະບັບປີ 2026',
        currentVersion: null,
      });

      await http()
        .get(`${MOBILE_DOCUMENTS}/${v1.id}/stream`)
        .set(auth(token))
        .expect(200);
      await http()
        .get(`${MOBILE_DOCUMENTS}/${v1.id}/download`)
        .set(auth(token))
        .expect(200);
    });

    it('lists the versions an employee may see', async () => {
      const { v1, v2 } = await publishedSeries();
      const v3 = data<DocBody>(
        await createRevision(v2.id, {
          confidentialityLevel: ConfidentialityLevel.INTERNAL,
        }).expect(201),
      );
      await publish(v3.id).expect(200);
      const v4 = data<DocBody>(await createRevision(v3.id).expect(201)); // draft
      const token = employeeToken();

      const res = await http()
        .get(`${MOBILE_DOCUMENTS}/${v1.id}/versions`)
        .set(auth(token))
        .expect(200);

      expect(data<VersionItem[]>(res).map((v) => v.id)).toEqual([v2.id, v1.id]);
      const ids = JSON.stringify(res.body);
      expect(ids).not.toContain(v3.id);
      expect(ids).not.toContain(v4.id);

      // The internal version in force is never revealed through an old version
      const old = await http()
        .get(`${MOBILE_DOCUMENTS}/${v2.id}`)
        .set(auth(token))
        .expect(200);
      expect(data(old)).toMatchObject({ currentVersion: null });

      await http()
        .get(`${MOBILE_DOCUMENTS}/${v3.id}/versions`)
        .set(auth(token))
        .expect(404);
    });

    it('counts only versions in force on category chips', async () => {
      await publishedSeries();
      const token = employeeToken();

      const res = await http()
        .get(MOBILE_CATEGORIES)
        .set(auth(token))
        .expect(200);
      const chip = data<{ id: number; documentCount: number }[]>(res).find(
        (c) => c.id === catA,
      );
      expect(chip?.documentCount).toBe(1);
    });

    it('keeps bookmarks on a version that gets superseded', async () => {
      const v1 = await publishedDoc();
      const token = employeeToken();
      await http()
        .post(`${MOBILE_BOOKMARKS}/${v1.id}`)
        .set(auth(token))
        .expect(200);

      const v2 = data<DocBody>(await createRevision(v1.id).expect(201));
      await publish(v2.id).expect(200);

      const res = await http()
        .get(MOBILE_BOOKMARKS)
        .set(auth(token))
        .expect(200);
      expect(
        data<{ id: string; status: string }[]>(res).map((d) => [
          d.id,
          d.status,
        ]),
      ).toEqual([[v1.id, DocumentStatus.SUPERSEDED]]);
    });
  });
});
