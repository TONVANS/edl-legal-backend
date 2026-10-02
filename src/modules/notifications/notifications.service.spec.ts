import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ConfidentialityLevel,
  DocumentStatus,
  NotificationSentStatus,
} from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { FcmMessagingService } from './fcm-messaging.service';
import { BROADCAST_TOPIC, NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prisma: {
    notificationLog: {
      create: jest.Mock;
      findMany: jest.Mock;
      findUniqueOrThrow: jest.Mock;
    };
    document: {
      findFirst: jest.Mock;
    };
  };
  let messaging: {
    send: jest.Mock;
    subscribeToTopic: jest.Mock;
    unsubscribeFromTopic: jest.Mock;
  };
  let audit: {
    logAndWait: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      notificationLog: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
      document: {
        findFirst: jest.fn(),
      },
    };

    messaging = {
      send: jest.fn(),
      subscribeToTopic: jest.fn(),
      unsubscribeFromTopic: jest.fn(),
    };

    audit = {
      logAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: FcmMessagingService, useValue: messaging },
        { provide: AuditService, useValue: audit },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'FCM_DRY_RUN') return true;
              if (key === 'NODE_ENV') return 'test';
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  describe('sendNewLegalNotice', () => {
    const doc = {
      id: 'doc-uuid-1',
      title: 'Title Lao 1',
      docNumber: '001/EDL',
      publishedYear: 2026,
      categoryName: 'Category Lao',
    };

    it('creates a SENT log when messaging succeeds', async () => {
      messaging.send.mockResolvedValue('msg-12345');
      const mockLog = {
        id: BigInt(1),
        documentId: doc.id,
        status: NotificationSentStatus.SENT,
        messageId: 'msg-12345',
      };
      prisma.notificationLog.create.mockResolvedValue(mockLog);

      const result = await service.sendNewLegalNotice(doc, 'admin-1', false);

      expect(result.success).toBe(true);
      expect(result.messageId).toBe('msg-12345');
      expect(messaging.send).toHaveBeenCalledWith(
        expect.objectContaining({
          topic: BROADCAST_TOPIC,
          notification: {
            title: `ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: ${doc.docNumber}`,
            body: doc.title,
          },
          data: expect.objectContaining({
            documentId: doc.id,
            docNumber: doc.docNumber,
            category: doc.categoryName,
            publishedYear: '2026',
          }) as unknown,
        }),
        true, // dryRun
      );
      expect(prisma.notificationLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          documentId: doc.id,
          status: NotificationSentStatus.SENT,
          messageId: 'msg-12345',
          isManual: false,
          sentById: 'admin-1',
        }) as unknown,
      });
    });

    it('creates a FAILED log when messaging throws and does not throw', async () => {
      messaging.send.mockRejectedValue(new Error('FCM connection error'));
      const mockLog = {
        id: BigInt(2),
        documentId: doc.id,
        status: NotificationSentStatus.FAILED,
        errorMessage: 'FCM connection error',
      };
      prisma.notificationLog.create.mockResolvedValue(mockLog);

      const result = await service.sendNewLegalNotice(doc, 'admin-1', false);

      expect(result.success).toBe(false);
      expect(result.error).toBe('FCM connection error');
      expect(prisma.notificationLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          documentId: doc.id,
          status: NotificationSentStatus.FAILED,
          errorMessage: 'FCM connection error',
        }) as unknown,
      });
    });
  });

  describe('list', () => {
    it('returns cursor-paginated results and nextCursor', async () => {
      const rows = [
        { id: BigInt(3), title: 'T3' },
        { id: BigInt(2), title: 'T2' },
        { id: BigInt(1), title: 'T1' },
      ];
      // limit = 2, returns 3 items -> hasMore = true
      prisma.notificationLog.findMany.mockResolvedValue(rows);

      const res = await service.list({ limit: 2 });

      expect(res.success).toBe(true);
      expect(res.data).toHaveLength(2);
      expect(res.meta.hasMore).toBe(true);
      expect(res.meta.nextCursor).toBe('2');
    });

    it('rejects invalid cursor with BadRequestException', async () => {
      await expect(service.list({ cursor: 'not-a-number' })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('manualSend', () => {
    const meta = { ip: '127.0.0.1', userAgent: 'test-agent' };

    it('throws NotFoundException when document does not exist', async () => {
      prisma.document.findFirst.mockResolvedValue(null);
      await expect(
        service.manualSend('doc-uuid', 'admin-1', meta),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when document is not published', async () => {
      prisma.document.findFirst.mockResolvedValue({
        id: 'doc-uuid',
        status: DocumentStatus.DRAFT,
        category: { name: 'Cat' },
      });
      await expect(
        service.manualSend('doc-uuid', 'admin-1', meta),
      ).rejects.toThrow(ConflictException);
    });

    it('throws BadRequestException when document is confidential or secret', async () => {
      prisma.document.findFirst.mockResolvedValue({
        id: 'doc-uuid',
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.CONFIDENTIAL,
        category: { name: 'Cat' },
      });
      await expect(
        service.manualSend('doc-uuid', 'admin-1', meta),
      ).rejects.toThrow(BadRequestException);
    });

    it('broadcasts successfully, audits PUSH_MANUAL, and returns log', async () => {
      const doc = {
        id: 'doc-uuid',
        title: 'Title',
        documentNumber: 'DOC-1',
        publishedYear: 2026,
        status: DocumentStatus.PUBLISHED,
        confidentialityLevel: ConfidentialityLevel.PUBLIC,
        category: { name: 'Cat' },
      };
      prisma.document.findFirst.mockResolvedValue(doc);
      messaging.send.mockResolvedValue('msg-abc');
      const mockLog = {
        id: BigInt(10),
        documentId: 'doc-uuid',
        status: NotificationSentStatus.SENT,
        messageId: 'msg-abc',
      };
      prisma.notificationLog.create.mockResolvedValue(mockLog);
      prisma.notificationLog.findUniqueOrThrow.mockResolvedValue(mockLog);

      const res = await service.manualSend('doc-uuid', 'admin-1', meta);

      expect(res).toEqual(mockLog);
      expect(audit.logAndWait).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.PUSH_MANUAL,
          adminId: 'admin-1',
          documentId: 'doc-uuid',
        }),
      );
    });
  });
});
