import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import {
  AdminRole,
  ConfidentialityLevel,
  NotificationSentStatus,
} from '../src/generated/prisma/client';
import { AuditService } from '../src/modules/audit/audit.service';
import { FcmMessagingService } from '../src/modules/notifications/fcm-messaging.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const PASSWORD = 'Str0ng!Passw0rd';
const NOTIFICATIONS = '/api/v1/notifications';
const DOCUMENTS = '/api/v1/documents';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF',
);

describe('Notifications (e2e - TOR §2.4, §6.1-6.3)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let config: ConfigService;
  let officerId: string;
  let officerToken: string;
  let catAId: number;
  let ipCounter = 0;
  let docCounter = 0;

  const mockMessaging = {
    send: jest.fn().mockResolvedValue('mock-msg-id-12345'),
    subscribeToTopic: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 }),
    unsubscribeFromTopic: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 }),
  };

  const http = () => request(app.getHttpServer());
  const nextIp = () =>
    `10.12.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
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
    return (res.body as { data: { accessToken: string } }).data.accessToken;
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

  async function createDoc(
    confidentialityLevel: ConfidentialityLevel = ConfidentialityLevel.INTERNAL,
  ) {
    const n = ++docCounter;
    let req = http()
      .post(DOCUMENTS)
      .set(auth(officerToken))
      .field('documentNumber', `${String(n).padStart(4, '0')}/NOTIF.HR`)
      .field('title', `Notification Document ${n}`)
      .field('effectiveDate', '2026-03-01T00:00:00Z')
      .field('categoryId', String(catAId))
      .field('confidentialityLevel', confidentialityLevel);

    req = req.attach('file', PDF, {
      filename: 'doc.pdf',
      contentType: 'application/pdf',
    });
    const res = await req.expect(201);
    return (
      res.body as {
        data: { id: string; documentNumber: string; title: string };
      }
    ).data;
  }

  beforeAll(async () => {
    ({ app, prisma, audit } = await createTestApp({
      overrideProviders: [
        { token: FcmMessagingService, useValue: mockMessaging },
      ],
    }));
    config = app.get(ConfigService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    mockMessaging.send.mockClear();
    mockMessaging.send.mockResolvedValue('mock-msg-id-12345');

    const officer = await createAdmin('officer', AdminRole.OFFICER);
    officerId = officer.id;
    officerToken = await loginToken('officer');

    const categories = await prisma.documentCategory.findMany({
      orderBy: { id: 'asc' },
    });
    catAId = categories[0].id;
  });

  describe('Publish auto-broadcast integration', () => {
    it('creates one SENT notification log on publish', async () => {
      const doc = await createDoc();

      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      expect(mockMessaging.send).toHaveBeenCalledTimes(1);
      expect(mockMessaging.send).toHaveBeenCalledWith(
        expect.objectContaining({
          topic: 'all_employees',
          notification: expect.objectContaining({
            title: `ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: ${doc.documentNumber}`,
            body: doc.title,
          }) as unknown,
        }),
        true, // dryRun in test environment
      );

      const logs = await prisma.notificationLog.findMany({
        where: { documentId: doc.id },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0].status).toBe(NotificationSentStatus.SENT);
      expect(logs[0].messageId).toBe('mock-msg-id-12345');
      expect(logs[0].isManual).toBe(false);
      expect(logs[0].sentById).toBe(officerId);
    });

    it.each([ConfidentialityLevel.CONFIDENTIAL, ConfidentialityLevel.SECRET])(
      'publishes a %s document without broadcasting it to employees',
      async (level) => {
        const doc = await createDoc(level);

        await http()
          .post(`${DOCUMENTS}/${doc.id}/publish`)
          .set(auth(officerToken))
          .expect(200);

        expect(mockMessaging.send).not.toHaveBeenCalled();
        const logs = await prisma.notificationLog.findMany({
          where: { documentId: doc.id },
        });
        expect(logs).toHaveLength(0);
      },
    );

    it('creates a FAILED log when FCM throws, and publish still returns 200', async () => {
      mockMessaging.send.mockRejectedValueOnce(
        new Error('FCM connection timed out'),
      );
      const doc = await createDoc();

      const res = await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      expect((res.body as { data: { status: string } }).data.status).toBe(
        'PUBLISHED',
      );

      const logs = await prisma.notificationLog.findMany({
        where: { documentId: doc.id },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0].status).toBe(NotificationSentStatus.FAILED);
      expect(logs[0].errorMessage).toBe('FCM connection timed out');
      expect(logs[0].isManual).toBe(false);
    });
  });

  describe('Manual send endpoint (POST /api/v1/notifications/send)', () => {
    it('manually broadcasts a published document, sets isManual=true, and audits PUSH_MANUAL', async () => {
      const doc = await createDoc();
      await http()
        .post(`${DOCUMENTS}/${doc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      mockMessaging.send.mockClear();
      mockMessaging.send.mockResolvedValueOnce('manual-msg-999');

      const res = await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(officerToken))
        .send({ documentId: doc.id })
        .expect(201);

      const log = (
        res.body as {
          data: {
            id: string;
            status: string;
            isManual: boolean;
            messageId: string;
          };
        }
      ).data;
      expect(log.status).toBe(NotificationSentStatus.SENT);
      expect(log.isManual).toBe(true);
      expect(log.messageId).toBe('manual-msg-999');

      await audit.flush();
      const auditRows = await prisma.documentLog.findMany({
        where: { action: 'PUSH_MANUAL', documentId: doc.id },
      });
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0].adminId).toBe(officerId);
    });

    it('returns 409 when attempting manual send on a DRAFT document', async () => {
      const doc = await createDoc();

      await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(officerToken))
        .send({ documentId: doc.id })
        .expect(409);
    });

    it('returns 400 when attempting manual send on a CONFIDENTIAL or SECRET document', async () => {
      const confidentialDoc = await createDoc(
        ConfidentialityLevel.CONFIDENTIAL,
      );
      await http()
        .post(`${DOCUMENTS}/${confidentialDoc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(officerToken))
        .send({ documentId: confidentialDoc.id })
        .expect(400);

      const secretDoc = await createDoc(ConfidentialityLevel.SECRET);
      await http()
        .post(`${DOCUMENTS}/${secretDoc.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(officerToken))
        .send({ documentId: secretDoc.id })
        .expect(400);
    });

    it('returns 404 for unknown document ID', async () => {
      await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(officerToken))
        .send({ documentId: 'd3b07384-d113-4944-9c8e-aa1234567890' })
        .expect(404);
    });
  });

  describe('History endpoint with cursor pagination (GET /api/v1/notifications)', () => {
    it('returns notification history with cursor pagination and relations', async () => {
      const doc1 = await createDoc();
      const doc2 = await createDoc();

      await http()
        .post(`${DOCUMENTS}/${doc1.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${DOCUMENTS}/${doc2.id}/publish`)
        .set(auth(officerToken))
        .expect(200);

      await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(officerToken))
        .send({ documentId: doc1.id })
        .expect(201);

      // Total 3 logs in DB: doc1 publish, doc2 publish, doc1 manual send
      // Query with limit=2
      const resPage1 = await http()
        .get(NOTIFICATIONS)
        .query({ limit: 2 })
        .set(auth(officerToken))
        .expect(200);

      const body1 = resPage1.body as {
        data: Array<{
          id: string;
          document: { id: string };
          sentBy: { id: string };
        }>;
        meta: { nextCursor: string; hasMore: boolean; limit: number };
      };

      expect(body1.data).toHaveLength(2);
      expect(body1.meta.hasMore).toBe(true);
      expect(typeof body1.meta.nextCursor).toBe('string');
      expect(body1.data[0].document).toBeDefined();
      expect(body1.data[0].sentBy).toBeDefined();

      // Query page 2 with cursor
      const resPage2 = await http()
        .get(NOTIFICATIONS)
        .query({ cursor: body1.meta.nextCursor, limit: 2 })
        .set(auth(officerToken))
        .expect(200);

      const body2 = resPage2.body as {
        data: Array<{ id: string }>;
        meta: { hasMore: boolean };
      };
      expect(body2.data).toHaveLength(1);
      expect(body2.meta.hasMore).toBe(false);

      // Query filtered by documentId
      const resDoc1 = await http()
        .get(NOTIFICATIONS)
        .query({ documentId: doc1.id })
        .set(auth(officerToken))
        .expect(200);

      const bodyDoc1 = resDoc1.body as { data: Array<{ documentId: string }> };
      expect(bodyDoc1.data).toHaveLength(2);
      expect(bodyDoc1.data.every((item) => item.documentId === doc1.id)).toBe(
        true,
      );
    });
  });

  describe('Authorization checks', () => {
    it('rejects employee token with 401 on notifications routes', async () => {
      const empToken = employeeToken();

      await http().get(NOTIFICATIONS).set(auth(empToken)).expect(401);

      await http()
        .post(`${NOTIFICATIONS}/send`)
        .set(auth(empToken))
        .send({ documentId: 'd3b07384-d113-4944-9c8e-aa1234567890' })
        .expect(401);
    });
  });
});
