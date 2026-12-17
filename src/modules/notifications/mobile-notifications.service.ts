import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MOBILE_VISIBLE_DOCUMENT_WHERE } from '../../common/utils/mobile-visibility';
import type { PaginationMeta } from '../../common/utils/pagination';
import {
  DocumentStatus,
  NotificationSentStatus,
  Prisma,
} from '../../generated/prisma/client';
import type { MobileCategoryRef } from '../mobile/mobile-documents.service';
import { PrismaService } from '../prisma/prisma.service';
import { ListMobileNotificationsDto } from './dto/list-mobile-notifications.dto';
import { BROADCAST_TOPIC } from './notifications.service';

export type MobileNotificationType = 'NEW' | 'REVISION';

export interface MobileNotificationDocumentRef {
  id: string;
  documentNumber: string;
  title: string;
  status: DocumentStatus;
  versionNo: number;
  publishedYear: number;
  effectiveDate: Date;
  category: MobileCategoryRef;
}

export interface MobileNotificationItem {
  id: string;
  documentId: string;
  title: string;
  body: string;
  type: MobileNotificationType;
  isManual: boolean;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
  document: MobileNotificationDocumentRef;
}

export interface MobileNotificationsListResponse {
  success: true;
  data: MobileNotificationItem[];
  meta: PaginationMeta & {
    unreadCount: number;
  };
}

export interface MobileUnreadCountResponse {
  unreadCount: number;
}

export interface MarkNotificationReadResponse {
  id: string;
  isRead: true;
  readAt: Date;
  unreadCount: number;
}

export interface MarkDocumentNotificationsReadResponse {
  documentId: string;
  markedCount: number;
  unreadCount: number;
}

export interface MarkAllNotificationsReadResponse {
  markedCount: number;
  unreadCount: number;
  readAt: Date;
}

function parseNotificationId(raw: string): bigint {
  if (!/^\d+$/.test(raw)) {
    throw new BadRequestException(
      'Notification ID must be a positive numeric string',
    );
  }
  const parsed = BigInt(raw);
  if (parsed <= 0n) {
    throw new BadRequestException(
      'Notification ID must be a positive numeric string',
    );
  }
  return parsed;
}

@Injectable()
export class MobileNotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  private visibleNotificationWhere(): Prisma.NotificationLogWhereInput {
    return {
      status: NotificationSentStatus.SENT,
      targetTopic: BROADCAST_TOPIC,
      document: MOBILE_VISIBLE_DOCUMENT_WHERE,
    };
  }

  private unreadNotificationWhere(
    employeeId: string,
    readAllId: bigint | null,
  ): Prisma.NotificationLogWhereInput {
    return {
      ...this.visibleNotificationWhere(),
      ...(readAllId !== null ? { id: { gt: readAllId } } : {}),
      reads: { none: { employeeId } },
    };
  }

  private async getReadWatermark(employeeId: string): Promise<{
    readAllId: bigint | null;
    readAllAt: Date | null;
  }> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        notificationsReadAllId: true,
        notificationsReadAllAt: true,
      },
    });
    return {
      readAllId: employee?.notificationsReadAllId ?? null,
      readAllAt: employee?.notificationsReadAllAt ?? null,
    };
  }

  /**
   * List sent notifications for visible documents, newest first, with per-employee
   * read/unread state and overall unreadCount in meta.
   */
  async list(
    employeeId: string,
    query: ListMobileNotificationsDto,
  ): Promise<MobileNotificationsListResponse> {
    const { unreadOnly = false, page = 1, limit = 20 } = query;
    const skip = (page - 1) * limit;
    const { readAllId, readAllAt } = await this.getReadWatermark(employeeId);

    const unreadWhere = this.unreadNotificationWhere(employeeId, readAllId);
    const listWhere = unreadOnly
      ? unreadWhere
      : this.visibleNotificationWhere();

    const [total, unreadCount, rows] = await Promise.all([
      this.prisma.notificationLog.count({ where: listWhere }),
      unreadOnly
        ? Promise.resolve<number | null>(null)
        : this.prisma.notificationLog.count({ where: unreadWhere }),
      this.prisma.notificationLog.findMany({
        where: listWhere,
        skip,
        take: limit,
        orderBy: { id: 'desc' },
        select: {
          id: true,
          title: true,
          body: true,
          isManual: true,
          createdAt: true,
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              status: true,
              versionNo: true,
              publishedYear: true,
              effectiveDate: true,
              category: { select: { id: true, code: true, name: true } },
            },
          },
          reads: {
            where: { employeeId },
            select: { readAt: true },
          },
        },
      }),
    ]);

    const items: MobileNotificationItem[] = rows
      .filter(
        (
          row,
        ): row is typeof row & {
          document: NonNullable<typeof row.document>;
        } => row.document !== null,
      )
      .map((row) => {
        const directRead = row.reads[0];
        const readViaAll = readAllId !== null && row.id <= readAllId;
        const isRead = Boolean(directRead) || readViaAll;
        const readAt = directRead?.readAt ?? (readViaAll ? readAllAt : null);

        return {
          id: row.id.toString(),
          documentId: row.document.id,
          title: row.title,
          body: row.body,
          type: row.document.versionNo > 1 ? 'REVISION' : 'NEW',
          isManual: row.isManual,
          isRead,
          readAt,
          createdAt: row.createdAt,
          document: row.document,
        };
      });

    return {
      success: true,
      data: items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        unreadCount: unreadCount ?? total,
      },
    };
  }

  /**
   * Lightweight count of unread visible notifications for app bell badge.
   */
  async getUnreadCount(employeeId: string): Promise<MobileUnreadCountResponse> {
    const { readAllId } = await this.getReadWatermark(employeeId);
    const unreadCount = await this.prisma.notificationLog.count({
      where: this.unreadNotificationWhere(employeeId, readAllId),
    });
    return { unreadCount };
  }

  /**
   * Mark a single notification as read for the authenticated employee (idempotent).
   */
  async markAsRead(
    employeeId: string,
    rawNotificationId: string,
  ): Promise<MarkNotificationReadResponse> {
    const notificationId = parseNotificationId(rawNotificationId);

    const notification = await this.prisma.notificationLog.findFirst({
      where: {
        id: notificationId,
        ...this.visibleNotificationWhere(),
      },
      select: { id: true },
    });

    if (!notification) {
      throw new NotFoundException('Notification unavailable');
    }

    const { readAllId, readAllAt } = await this.getReadWatermark(employeeId);

    let readAt: Date;
    if (readAllId !== null && notificationId <= readAllId) {
      readAt = readAllAt ?? new Date();
    } else {
      const receipt = await this.prisma.employeeNotificationRead.upsert({
        where: {
          employeeId_notificationId: {
            employeeId,
            notificationId,
          },
        },
        create: {
          employeeId,
          notificationId,
        },
        update: {},
        select: { readAt: true },
      });
      readAt = receipt.readAt;
    }

    const unreadCount = await this.prisma.notificationLog.count({
      where: this.unreadNotificationWhere(employeeId, readAllId),
    });

    return {
      id: notificationId.toString(),
      isRead: true,
      readAt,
      unreadCount,
    };
  }

  /**
   * Mark all unread notifications belonging to a specific document as read.
   * Useful when opening a document directly from an FCM push tap (which carries documentId).
   */
  async markDocumentNotificationsAsRead(
    employeeId: string,
    documentId: string,
  ): Promise<MarkDocumentNotificationsReadResponse> {
    const { readAllId } = await this.getReadWatermark(employeeId);

    const unreadRows = await this.prisma.notificationLog.findMany({
      where: {
        ...this.unreadNotificationWhere(employeeId, readAllId),
        documentId,
      },
      select: { id: true },
    });

    if (unreadRows.length > 0) {
      await this.prisma.employeeNotificationRead.createMany({
        data: unreadRows.map((row) => ({
          employeeId,
          notificationId: row.id,
        })),
        skipDuplicates: true,
      });
    }

    const unreadCount = await this.prisma.notificationLog.count({
      where: this.unreadNotificationWhere(employeeId, readAllId),
    });

    return {
      documentId,
      markedCount: unreadRows.length,
      unreadCount,
    };
  }

  /**
   * Mark all currently visible notifications as read using an O(1) high-water mark.
   * Notifications sent after this call will remain unread.
   */
  async markAllAsRead(
    employeeId: string,
  ): Promise<MarkAllNotificationsReadResponse> {
    const now = new Date();
    const [{ readAllId }, latest] = await Promise.all([
      this.getReadWatermark(employeeId),
      this.prisma.notificationLog.findFirst({
        where: this.visibleNotificationWhere(),
        orderBy: { id: 'desc' },
        select: { id: true },
      }),
    ]);

    if (!latest) {
      return { markedCount: 0, unreadCount: 0, readAt: now };
    }

    const markedCount = await this.prisma.notificationLog.count({
      where: this.unreadNotificationWhere(employeeId, readAllId),
    });

    if (readAllId === null || latest.id > readAllId) {
      await this.prisma.$transaction([
        this.prisma.employee.update({
          where: { id: employeeId },
          data: {
            notificationsReadAllId: latest.id,
            notificationsReadAllAt: now,
          },
        }),
        this.prisma.employeeNotificationRead.deleteMany({
          where: {
            employeeId,
            notificationId: { lte: latest.id },
          },
        }),
      ]);
    }

    return {
      markedCount,
      unreadCount: 0,
      readAt: now,
    };
  }
}
