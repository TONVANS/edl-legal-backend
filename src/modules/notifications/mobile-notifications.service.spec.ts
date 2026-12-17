import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MOBILE_VISIBLE_DOCUMENT_WHERE } from '../../common/utils/mobile-visibility';
import {
  DocumentStatus,
  NotificationSentStatus,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MobileNotificationsService } from './mobile-notifications.service';
import { BROADCAST_TOPIC } from './notifications.service';

const EMP_ID = '11111111-1111-4111-8111-111111111111';
const DOC_ID = '22222222-2222-4222-8222-222222222222';

function makeNotificationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: BigInt(10),
    title: 'ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: 0725/EDL.HR',
    body: 'ລະບຽບການ',
    isManual: false,
    createdAt: new Date('2026-12-16T07:41:40.000Z'),
    document: {
      id: DOC_ID,
      documentNumber: '0725/EDL.HR',
      title: 'ລະບຽບການ',
      status: DocumentStatus.PUBLISHED,
      versionNo: 1,
      publishedYear: 2026,
      effectiveDate: new Date('2026-03-01T00:00:00.000Z'),
      category: { id: 1, code: 'REGULATION', name: 'ລະບຽບການ' },
    },
    reads: [] as { readAt: Date }[],
    ...overrides,
  };
}

describe('MobileNotificationsService', () => {
  let service: MobileNotificationsService;
  let prisma: {
    employee: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    notificationLog: {
      count: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
    };
    employeeNotificationRead: {
      upsert: jest.Mock;
      createMany: jest.Mock;
      deleteMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      employee: {
        findUnique: jest.fn().mockResolvedValue({
          notificationsReadAllId: null,
          notificationsReadAllAt: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      notificationLog: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      employeeNotificationRead: {
        upsert: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };

    service = new MobileNotificationsService(
      prisma as unknown as PrismaService,
    );
  });

  describe('list', () => {
    it('lists visible notifications with computed isRead, type, and meta.unreadCount', async () => {
      const readAllAt = new Date('2026-12-15T00:00:00.000Z');
      const directReadAt = new Date('2026-12-16T08:00:00.000Z');
      prisma.employee.findUnique.mockResolvedValue({
        notificationsReadAllId: BigInt(5),
        notificationsReadAllAt: readAllAt,
      });
      prisma.notificationLog.count
        .mockResolvedValueOnce(3) // total
        .mockResolvedValueOnce(1); // unreadCount
      prisma.notificationLog.findMany.mockResolvedValue([
        makeNotificationRow({
          id: BigInt(12),
          document: {
            ...makeNotificationRow().document,
            versionNo: 2,
          },
          reads: [],
        }),
        makeNotificationRow({
          id: BigInt(10),
          reads: [{ readAt: directReadAt }],
        }),
        makeNotificationRow({
          id: BigInt(5),
          reads: [],
        }),
      ]);

      const result = await service.list(EMP_ID, { page: 1, limit: 20 });

      expect(result.success).toBe(true);
      expect(result.meta).toEqual({
        total: 3,
        page: 1,
        limit: 20,
        totalPages: 1,
        unreadCount: 1,
      });
      expect(result.data).toHaveLength(3);
      // id 12: unread + REVISION (versionNo 2)
      expect(result.data[0]).toMatchObject({
        id: '12',
        type: 'REVISION',
        isRead: false,
        readAt: null,
      });
      // id 10: directly read
      expect(result.data[1]).toMatchObject({
        id: '10',
        type: 'NEW',
        isRead: true,
        readAt: directReadAt,
      });
      // id 5: read via watermark (<= 5)
      expect(result.data[2]).toMatchObject({
        id: '5',
        isRead: true,
        readAt: readAllAt,
      });
    });

    it('filters unread only when unreadOnly=true without extra count query', async () => {
      prisma.employee.findUnique.mockResolvedValue({
        notificationsReadAllId: BigInt(5),
        notificationsReadAllAt: new Date('2026-12-15T00:00:00.000Z'),
      });
      prisma.notificationLog.count.mockResolvedValueOnce(1);
      prisma.notificationLog.findMany.mockResolvedValue([
        makeNotificationRow({ id: BigInt(12) }),
      ]);

      const result = await service.list(EMP_ID, {
        unreadOnly: true,
        page: 1,
        limit: 20,
      });

      expect(prisma.notificationLog.count).toHaveBeenCalledTimes(1);
      expect(prisma.notificationLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: NotificationSentStatus.SENT,
            targetTopic: BROADCAST_TOPIC,
            document: MOBILE_VISIBLE_DOCUMENT_WHERE,
            id: { gt: BigInt(5) },
            reads: { none: { employeeId: EMP_ID } },
          },
        }),
      );
      expect(result.meta.total).toBe(1);
      expect(result.meta.unreadCount).toBe(1);
    });
  });

  describe('getUnreadCount', () => {
    it('returns unread notification count respecting watermark and individual reads', async () => {
      prisma.employee.findUnique.mockResolvedValue({
        notificationsReadAllId: BigInt(10),
        notificationsReadAllAt: new Date(),
      });
      prisma.notificationLog.count.mockResolvedValue(4);

      const res = await service.getUnreadCount(EMP_ID);

      expect(res).toEqual({ unreadCount: 4 });
      expect(prisma.notificationLog.count).toHaveBeenCalledWith({
        where: {
          status: NotificationSentStatus.SENT,
          targetTopic: BROADCAST_TOPIC,
          document: MOBILE_VISIBLE_DOCUMENT_WHERE,
          id: { gt: BigInt(10) },
          reads: { none: { employeeId: EMP_ID } },
        },
      });
    });
  });

  describe('markAsRead', () => {
    it('rejects non-numeric notification IDs with BadRequestException', async () => {
      await expect(service.markAsRead(EMP_ID, 'abc')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.markAsRead(EMP_ID, '0')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws NotFoundException if notification does not exist or is not visible', async () => {
      prisma.notificationLog.findFirst.mockResolvedValue(null);
      await expect(service.markAsRead(EMP_ID, '99')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('upserts individual read receipt when above watermark and returns updated unreadCount', async () => {
      const readAt = new Date('2026-12-17T08:00:00.000Z');
      prisma.notificationLog.findFirst.mockResolvedValue({ id: BigInt(20) });
      prisma.employeeNotificationRead.upsert.mockResolvedValue({ readAt });
      prisma.notificationLog.count.mockResolvedValue(2);

      const res = await service.markAsRead(EMP_ID, '20');

      expect(prisma.employeeNotificationRead.upsert).toHaveBeenCalledWith({
        where: {
          employeeId_notificationId: {
            employeeId: EMP_ID,
            notificationId: BigInt(20),
          },
        },
        create: {
          employeeId: EMP_ID,
          notificationId: BigInt(20),
        },
        update: {},
        select: { readAt: true },
      });
      expect(res).toEqual({
        id: '20',
        isRead: true,
        readAt,
        unreadCount: 2,
      });
    });

    it('skips upsert when notification is already covered by read-all watermark', async () => {
      const readAllAt = new Date('2026-12-16T00:00:00.000Z');
      prisma.notificationLog.findFirst.mockResolvedValue({ id: BigInt(5) });
      prisma.employee.findUnique.mockResolvedValue({
        notificationsReadAllId: BigInt(10),
        notificationsReadAllAt: readAllAt,
      });
      prisma.notificationLog.count.mockResolvedValue(1);

      const res = await service.markAsRead(EMP_ID, '5');

      expect(prisma.employeeNotificationRead.upsert).not.toHaveBeenCalled();
      expect(res).toEqual({
        id: '5',
        isRead: true,
        readAt: readAllAt,
        unreadCount: 1,
      });
    });
  });

  describe('markDocumentNotificationsAsRead', () => {
    it('marks all unread notifications for the given documentId as read', async () => {
      prisma.notificationLog.findMany.mockResolvedValue([
        { id: BigInt(18) },
        { id: BigInt(20) },
      ]);
      prisma.notificationLog.count.mockResolvedValue(3);

      const res = await service.markDocumentNotificationsAsRead(EMP_ID, DOC_ID);

      expect(prisma.employeeNotificationRead.createMany).toHaveBeenCalledWith({
        data: [
          { employeeId: EMP_ID, notificationId: BigInt(18) },
          { employeeId: EMP_ID, notificationId: BigInt(20) },
        ],
        skipDuplicates: true,
      });
      expect(res).toEqual({
        documentId: DOC_ID,
        markedCount: 2,
        unreadCount: 3,
      });
    });
  });

  describe('markAllAsRead', () => {
    it('advances watermark to latest visible notification and prunes redundant rows', async () => {
      prisma.notificationLog.findFirst.mockResolvedValue({ id: BigInt(20) });
      prisma.notificationLog.count.mockResolvedValue(5);

      const res = await service.markAllAsRead(EMP_ID);

      expect(prisma.employee.update).toHaveBeenCalledWith({
        where: { id: EMP_ID },
        data: {
          notificationsReadAllId: BigInt(20),
          notificationsReadAllAt: expect.any(Date) as Date,
        },
      });
      expect(prisma.employeeNotificationRead.deleteMany).toHaveBeenCalledWith({
        where: {
          employeeId: EMP_ID,
          notificationId: { lte: BigInt(20) },
        },
      });
      expect(res.markedCount).toBe(5);
      expect(res.unreadCount).toBe(0);
    });

    it('returns markedCount 0 when there are no visible notifications', async () => {
      prisma.notificationLog.findFirst.mockResolvedValue(null);

      const res = await service.markAllAsRead(EMP_ID);

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(res.markedCount).toBe(0);
      expect(res.unreadCount).toBe(0);
    });
  });
});
