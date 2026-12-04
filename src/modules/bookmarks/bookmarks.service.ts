import { Injectable, NotFoundException } from '@nestjs/common';
import { MOBILE_VISIBLE_DOCUMENT_WHERE } from '../../common/utils/mobile-visibility';
import { paginated, PaginatedResponse } from '../../common/utils/pagination';
import { DocumentStatus, Prisma } from '../../generated/prisma/client';
import {
  MobileCategoryRef,
  MobileTypeRef,
} from '../mobile/mobile-documents.service';
import { PrismaService } from '../prisma/prisma.service';
import { ListBookmarksQueryDto } from './dto/list-bookmarks-query.dto';

export interface BookmarkedDocumentItem {
  id: string;
  documentNumber: string;
  title: string;
  summary: string | null;
  /** PUBLISHED = ມີຜົນບັງຄັບໃຊ້, SUPERSEDED = ຖືກລົບລ້າງ (kept, still openable) */
  status: DocumentStatus;
  versionNo: number;
  publishedYear: number;
  effectiveDate: Date;
  fileName: string;
  fileSize: number;
  viewCount: number;
  category: MobileCategoryRef;
  type: MobileTypeRef | null;
  isBookmarked: true;
  bookmarkedAt: Date;
}

@Injectable()
export class BookmarksService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * List all documents bookmarked by the employee that are STILL VISIBLE
   * (PUBLISHED or SUPERSEDED, not deleted, PUBLIC only). If a document
   * was changed to INTERNAL or soft-deleted, it is automatically
   * filtered out; a superseded one stays, flagged by its status (TOR §2.3, §6.5.1).
   */
  async listBookmarks(
    employeeId: string,
    query: ListBookmarksQueryDto,
  ): Promise<PaginatedResponse<BookmarkedDocumentItem>> {
    const { page = 1, limit = 20 } = query;
    const skip = (page - 1) * limit;

    const where: Prisma.BookmarkWhereInput = {
      employeeId,
      document: MOBILE_VISIBLE_DOCUMENT_WHERE,
    };

    const [total, bookmarks] = await Promise.all([
      this.prisma.bookmark.count({ where }),
      this.prisma.bookmark.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          document: {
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
            },
          },
        },
      }),
    ]);

    const items: BookmarkedDocumentItem[] = bookmarks.map((b) => ({
      ...b.document,
      isBookmarked: true,
      bookmarkedAt: b.createdAt,
    }));

    return paginated(items, total, page, limit);
  }

  /**
   * Save document to employee's bookmarks.
   * Enforces that the document is currently visible (returns 404 otherwise).
   * Idempotent: repeated calls succeed without error (TOR §6.5.1, §6.5.2).
   */
  async addBookmark(
    employeeId: string,
    documentId: string,
  ): Promise<{ success: true }> {
    const document = await this.prisma.document.findFirst({
      where: {
        id: documentId,
        ...MOBILE_VISIBLE_DOCUMENT_WHERE,
      },
      select: { id: true },
    });

    if (!document) {
      throw new NotFoundException('Document unavailable');
    }

    await this.prisma.bookmark.upsert({
      where: {
        employeeId_documentId: {
          employeeId,
          documentId,
        },
      },
      create: {
        employeeId,
        documentId,
      },
      update: {},
    });

    return { success: true };
  }

  /**
   * Remove document from employee bookmarks.
   * Idempotent: deleting an un-bookmarked document succeeds with success: true (TOR §6.5.2).
   */
  async removeBookmark(
    employeeId: string,
    documentId: string,
  ): Promise<{ success: true }> {
    await this.prisma.bookmark.deleteMany({
      where: {
        employeeId,
        documentId,
      },
    });

    return { success: true };
  }
}
