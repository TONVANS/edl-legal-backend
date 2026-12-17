import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Message } from 'firebase-admin/messaging';
import {
  MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS,
  MOBILE_VISIBLE_STATUSES,
} from '../../common/utils/mobile-visibility';
import type { RequestMeta } from '../../common/utils/request-meta';
import {
  DocumentStatus,
  NotificationSentStatus,
  Prisma,
} from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueryNotificationDto } from './dto/query-notification.dto';
import { FcmMessagingService } from './fcm-messaging.service';

export const BROADCAST_TOPIC = 'all_employees';

export interface LegalNoticeDocument {
  id: string;
  title: string;
  docNumber: string;
  publishedYear: number;
  categoryName?: string;
  /** > 1 announces a revision instead of a new document. */
  versionNo?: number;
  /** The version a revision replaces; only set when employees may see it. */
  previous?: { id: string; docNumber: string } | null;
}

/** What `announce` needs to know about a published document. */
export interface AnnouncedDocument {
  id: string;
  title: string;
  documentNumber: string;
  publishedYear: number;
  categoryName: string;
  seriesId: string;
  versionNo: number;
}

export interface SendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  log: Prisma.NotificationLogGetPayload<Record<string, never>>;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly isDryRun: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: FcmMessagingService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {
    this.isDryRun =
      this.config.get<boolean>('FCM_DRY_RUN') ??
      this.config.get<string>('NODE_ENV') !== 'production';

    const nodeEnv = this.config.get<string>('NODE_ENV') ?? 'unset';
    if (this.isDryRun) {
      this.logger.warn(
        `FCM is running in DRY-RUN mode (FCM_DRY_RUN=true, NODE_ENV=${nodeEnv}): notifications will be validated only and NOT delivered to devices`,
      );
    } else {
      this.logger.log(
        `FCM is running in LIVE delivery mode (FCM_DRY_RUN=false, NODE_ENV=${nodeEnv})`,
      );
    }
  }

  async sendNewLegalNotice(
    document: LegalNoticeDocument,
    sentById?: string,
    isManual = false,
  ): Promise<SendResult> {
    const isRevision = (document.versionNo ?? 1) > 1;
    const previous = isRevision ? document.previous : null;
    const title = isRevision
      ? `ຟຟລ ແຈ້ງການປັບປຸງເອກະສານເລກທີ: ${document.docNumber}`
      : `ຟຟລ ແຈ້ງການນິຕິກຳໃໝ່: ${document.docNumber}`;
    const body = previous
      ? `${document.title} (ແທນສະບັບ ${previous.docNumber})`
      : document.title;

    const payload: Message = {
      topic: BROADCAST_TOPIC,
      notification: { title, body },
      data: {
        documentId: document.id,
        docNumber: document.docNumber,
        category: document.categoryName || 'ນິຕິກຳ',
        publishedYear: document.publishedYear.toString(),
        type: isRevision ? 'REVISION' : 'NEW',
        ...(previous && {
          previousDocumentId: previous.id,
          previousDocNumber: previous.docNumber,
        }),
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
        route: '/documents/detail',
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'edl_legal_announcements',
          sound: 'default',
        },
      },
      apns: {
        payload: {
          aps: {
            sound: 'default',
            contentAvailable: true,
          },
        },
      },
    };

    const base = {
      documentId: document.id,
      title,
      body,
      targetTopic: BROADCAST_TOPIC,
      isManual,
      sentById: sentById ?? null,
    };

    try {
      const messageId = await this.messaging.send(payload, this.isDryRun);
      this.logger.log(
        `Dispatched FCM broadcast to topic '${BROADCAST_TOPIC}' (dryRun=${this.isDryRun}, docId=${document.id}): ${messageId}`,
      );
      const log = await this.prisma.notificationLog.create({
        data: {
          ...base,
          status: NotificationSentStatus.SENT,
          messageId,
        },
      });
      return { success: true, messageId, log };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(
        `FCM dispatch error (dryRun=${this.isDryRun}, docId=${document.id}): ${errorMessage}`,
      );
      const log = await this.prisma.notificationLog.create({
        data: {
          ...base,
          status: NotificationSentStatus.FAILED,
          errorMessage,
        },
      });
      return { success: false, error: errorMessage, log };
    }
  }

  async list(query: QueryNotificationDto) {
    const limit = query.limit ?? 20;
    let cursorId: bigint | undefined;

    if (query.cursor) {
      try {
        cursorId = BigInt(query.cursor);
      } catch {
        throw new BadRequestException('cursor must be a valid numeric string');
      }
    }

    const where: Prisma.NotificationLogWhereInput = {
      ...(query.documentId && { documentId: query.documentId }),
      ...(cursorId !== undefined && { id: { lt: cursorId } }),
    };

    const items = await this.prisma.notificationLog.findMany({
      where,
      take: limit + 1,
      orderBy: { id: 'desc' },
      include: {
        sentBy: { select: { id: true, fullName: true } },
        document: { select: { id: true, documentNumber: true, title: true } },
      },
    });

    const hasMore = items.length > limit;
    const data = hasMore ? items.slice(0, limit) : items;
    const nextCursor =
      hasMore && data.length > 0 ? data[data.length - 1].id.toString() : null;

    return {
      success: true as const,
      data,
      meta: {
        nextCursor,
        hasMore,
        limit,
      },
    };
  }

  /**
   * Broadcast a published document; a revision names the version it replaces
   * when that version is one employees may see.
   */
  async announce(
    document: AnnouncedDocument,
    sentById?: string,
    isManual = false,
  ): Promise<SendResult> {
    const previous =
      document.versionNo > 1
        ? await this.findPreviousVisibleVersion(document)
        : null;
    return this.sendNewLegalNotice(
      {
        id: document.id,
        title: document.title,
        docNumber: document.documentNumber,
        publishedYear: document.publishedYear,
        categoryName: document.categoryName,
        versionNo: document.versionNo,
        previous,
      },
      sentById,
      isManual,
    );
  }

  /**
   * The nearest earlier version that was in force (PUBLISHED or SUPERSEDED),
   * or null when it is internal (admin-only): its number must never reach employees.
   */
  private async findPreviousVisibleVersion(document: {
    seriesId: string;
    versionNo: number;
  }): Promise<{ id: string; docNumber: string } | null> {
    const previous = await this.prisma.document.findFirst({
      where: {
        seriesId: document.seriesId,
        versionNo: { lt: document.versionNo },
        status: { in: [...MOBILE_VISIBLE_STATUSES] },
        deletedAt: null,
      },
      orderBy: { versionNo: 'desc' },
      select: { id: true, documentNumber: true, confidentialityLevel: true },
    });
    if (
      !previous ||
      !MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS.includes(
        previous.confidentialityLevel,
      )
    ) {
      return null;
    }
    return { id: previous.id, docNumber: previous.documentNumber };
  }

  async manualSend(documentId: string, actorId: string, meta: RequestMeta) {
    const doc = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      include: { category: { select: { name: true } } },
    });

    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    if (doc.status !== DocumentStatus.PUBLISHED) {
      throw new ConflictException('Only published documents can be broadcast');
    }
    if (
      !MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS.includes(doc.confidentialityLevel)
    ) {
      throw new BadRequestException(
        'Internal documents cannot be broadcast to all employees',
      );
    }

    const result = await this.announce(
      {
        id: doc.id,
        title: doc.title,
        documentNumber: doc.documentNumber,
        publishedYear: doc.publishedYear,
        categoryName: doc.category.name,
        seriesId: doc.seriesId,
        versionNo: doc.versionNo,
      },
      actorId,
      true,
    );

    await this.audit.logAndWait({
      action: AuditAction.PUSH_MANUAL,
      adminId: actorId,
      documentId: doc.id,
      details: {
        documentNumber: doc.documentNumber,
        title: doc.title,
        status: result.log.status,
        messageId: result.log.messageId,
      },
      ...meta,
    });

    return this.prisma.notificationLog.findUniqueOrThrow({
      where: { id: result.log.id },
      include: {
        sentBy: { select: { id: true, fullName: true } },
        document: { select: { id: true, documentNumber: true, title: true } },
      },
    });
  }
}
