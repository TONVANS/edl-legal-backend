import { Injectable, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { escapeLike } from '../../common/utils/like-escape';
import {
  MOBILE_CURRENT_DOCUMENT_WHERE,
  MOBILE_VISIBLE_DOCUMENT_WHERE,
} from '../../common/utils/mobile-visibility';
import { paginated, PaginatedResponse } from '../../common/utils/pagination';
import type { RequestMeta } from '../../common/utils/request-meta';
import { sendPdfStream } from '../../common/utils/stream-response';
import { DocumentStatus, Prisma } from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { SearchMobileDocumentsDto } from './dto/search-mobile-documents.dto';

export interface MobileCategoryRef {
  id: number;
  code: string;
  name: string;
}

export interface MobileTypeRef {
  id: number;
  code: string;
  name: string;
}

export interface MobileDocumentListItem {
  id: string;
  documentNumber: string;
  title: string;
  summary: string | null;
  /** PUBLISHED = ມີຜົນບັງຄັບໃຊ້ (in force), SUPERSEDED = ຖືກລົບລ້າງ */
  status: DocumentStatus;
  versionNo: number;
  publishedYear: number;
  effectiveDate: Date;
  fileName: string;
  fileSize: number;
  viewCount: number;
  category: MobileCategoryRef;
  type: MobileTypeRef | null;
  isBookmarked: boolean;
}

export interface MobileVersionRef {
  id: string;
  documentNumber: string;
  title: string;
  versionNo: number;
}

export interface MobileDocumentDetail extends MobileDocumentListItem {
  expiryDate: Date | null;
  downloadCount: number;
  changeSummary: string | null;
  /** For a superseded version: the visible version in force, else null. */
  currentVersion: MobileVersionRef | null;
  createdAt: Date;
  updatedAt: Date;
}

const VERSION_SELECT = {
  id: true,
  documentNumber: true,
  title: true,
  versionNo: true,
  status: true,
  effectiveDate: true,
  publishedYear: true,
  changeSummary: true,
  fileSize: true,
} satisfies Prisma.DocumentSelect;

export type MobileDocumentVersion = Prisma.DocumentGetPayload<{
  select: typeof VERSION_SELECT;
}>;

@Injectable()
export class MobileDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Search and list published, non-deleted public documents for mobile employees.
   * Accelerates keyword lookups using PostgreSQL pg_trgm GIN indexes.
   * Computes isBookmarked per caller. Never returns storageKey (TOR §2.2, §6.5.1, §6.5.4).
   */
  async searchPublishedDocuments(
    query: SearchMobileDocumentsDto,
    employeeId: string,
  ): Promise<PaginatedResponse<MobileDocumentListItem>> {
    const {
      keyword,
      categoryId,
      publishedYear,
      includeSuperseded,
      page = 1,
      limit = 20,
    } = query;
    const skip = (page - 1) * limit;

    // Visibility stays its own AND clause so no filter key can ever overwrite it.
    const clauses: Prisma.DocumentWhereInput[] = [
      includeSuperseded
        ? MOBILE_VISIBLE_DOCUMENT_WHERE
        : MOBILE_CURRENT_DOCUMENT_WHERE,
      {
        ...(categoryId !== undefined && { categoryId }),
        ...(publishedYear !== undefined && { publishedYear }),
      },
    ];

    const trimmedKw = keyword?.trim();
    if (trimmedKw) {
      const escaped = escapeLike(trimmedKw);
      clauses.push({
        OR: [
          { title: { contains: escaped, mode: 'insensitive' } },
          { documentNumber: { contains: escaped, mode: 'insensitive' } },
          { summary: { contains: escaped, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.DocumentWhereInput = { AND: clauses };

    const [total, documents] = await Promise.all([
      this.prisma.document.count({ where }),
      this.prisma.document.findMany({
        where,
        skip,
        take: limit,
        orderBy: [
          { effectiveDate: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        select: {
          id: true,
          documentNumber: true,
          title: true,
          summary: true,
          status: true,
          versionNo: true,
          publishedYear: true,
          effectiveDate: true,
          fileName: true,
          fileSize: true,
          viewCount: true,
          category: { select: { id: true, code: true, name: true } },
          type: { select: { id: true, code: true, name: true } },
          bookmarks: {
            where: { employeeId },
            select: { createdAt: true },
          },
        },
      }),
    ]);

    const items: MobileDocumentListItem[] = documents.map((doc) => {
      const { bookmarks, ...rest } = doc;
      return {
        ...rest,
        isBookmarked: bookmarks.length > 0,
      };
    });

    return paginated(items, total, page, limit);
  }

  /**
   * Get single document detail for mobile employee. Enforces visibility boundaries.
   * Increments viewCount and audits VIEW with employee actor (TOR §6.5.1, §6.5.4).
   */
  async getDocumentDetail(
    id: string,
    employeeId: string,
    meta: RequestMeta,
  ): Promise<MobileDocumentDetail> {
    const document = await this.prisma.document.findFirst({
      where: {
        id,
        ...MOBILE_VISIBLE_DOCUMENT_WHERE,
      },
      select: {
        id: true,
        documentNumber: true,
        title: true,
        summary: true,
        status: true,
        versionNo: true,
        seriesId: true,
        changeSummary: true,
        publishedYear: true,
        effectiveDate: true,
        expiryDate: true,
        fileName: true,
        fileSize: true,
        viewCount: true,
        downloadCount: true,
        createdAt: true,
        updatedAt: true,
        category: { select: { id: true, code: true, name: true } },
        type: { select: { id: true, code: true, name: true } },
        bookmarks: {
          where: { employeeId },
          select: { createdAt: true },
        },
      },
    });

    if (!document) {
      throw new NotFoundException('Document unavailable');
    }

    // Fire-and-forget view count increment & audit trail
    this.prisma.document
      .update({
        where: { id },
        data: { viewCount: { increment: 1 } },
      })
      .catch(() => {});

    this.audit.log({
      action: AuditAction.VIEW,
      employeeId,
      documentId: id,
      ...meta,
    });

    // seriesId is internal: used here, not returned.
    const { bookmarks, seriesId, ...rest } = document;
    const currentVersion =
      document.status === DocumentStatus.SUPERSEDED
        ? await this.prisma.document.findFirst({
            where: { ...MOBILE_CURRENT_DOCUMENT_WHERE, seriesId },
            select: {
              id: true,
              documentNumber: true,
              title: true,
              versionNo: true,
            },
          })
        : null;

    return {
      ...rest,
      viewCount: document.viewCount + 1,
      isBookmarked: bookmarks.length > 0,
      currentVersion,
    };
  }

  /**
   * Versions of the document's series the employee may see (in force or
   * superseded, public only), newest first. Not audited: opening a
   * version is (TOR §6.5.1).
   */
  async listVersions(id: string): Promise<MobileDocumentVersion[]> {
    const document = await this.prisma.document.findFirst({
      where: { id, ...MOBILE_VISIBLE_DOCUMENT_WHERE },
      select: { seriesId: true },
    });
    if (!document) {
      throw new NotFoundException('Document unavailable');
    }
    return this.prisma.document.findMany({
      where: { ...MOBILE_VISIBLE_DOCUMENT_WHERE, seriesId: document.seriesId },
      orderBy: { versionNo: 'desc' },
      select: VERSION_SELECT,
    });
  }

  /**
   * Byte-range inline streaming for mobile PDF viewer.
   * Audits STREAM on the initial request chunk (start === 0) only upon success (TOR §6.5.1, §6.5.4).
   */
  async streamPdf(
    id: string,
    employeeId: string,
    rangeHeader: string | undefined,
    res: Response,
    meta: RequestMeta,
  ): Promise<void> {
    const document = await this.prisma.document.findFirst({
      where: {
        id,
        ...MOBILE_VISIBLE_DOCUMENT_WHERE,
      },
      select: {
        storageKey: true,
        fileName: true,
        fileSize: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Document unavailable');
    }

    const result = await sendPdfStream(res, {
      storage: this.storage,
      key: document.storageKey,
      fileSize: document.fileSize,
      rangeHeader,
      disposition: 'inline',
      fileName: document.fileName,
    });

    // Audit only the initial request of a viewing session (no Range or byte 0),
    // and only when the stream succeeded (status 200 or 206)
    if (result.status !== 416 && (result.start ?? 0) === 0) {
      this.audit.log({
        action: AuditAction.STREAM,
        employeeId,
        documentId: id,
        ...meta,
      });
    }
  }

  /**
   * Binary download endpoint for mobile local offline caching.
   * Increments downloadCount and audits DOWNLOAD on success (TOR §2.3, §6.5.4).
   */
  async downloadPdf(
    id: string,
    employeeId: string,
    res: Response,
    meta: RequestMeta,
  ): Promise<void> {
    const document = await this.prisma.document.findFirst({
      where: {
        id,
        ...MOBILE_VISIBLE_DOCUMENT_WHERE,
      },
      select: {
        storageKey: true,
        fileName: true,
        fileSize: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Document unavailable');
    }

    const result = await sendPdfStream(res, {
      storage: this.storage,
      key: document.storageKey,
      fileSize: document.fileSize,
      disposition: 'attachment',
      fileName: document.fileName,
    });

    if (result.status !== 416) {
      await this.prisma.document
        .update({
          where: { id },
          data: { downloadCount: { increment: 1 } },
        })
        .catch(() => {});

      this.audit.log({
        action: AuditAction.DOWNLOAD,
        employeeId,
        documentId: id,
        ...meta,
      });
    }
  }
}
