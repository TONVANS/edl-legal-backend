import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { escapeLike } from '../../common/utils/like-escape';
import {
  assertValidPdf,
  sanitizeFileName,
} from '../../common/utils/file-helper';
import { paginated } from '../../common/utils/pagination';
import type { PaginatedResponse } from '../../common/utils/pagination';
import { derivePublishedYear } from '../../common/utils/published-year';
import type { RequestMeta } from '../../common/utils/request-meta';
import { sendPdfStream } from '../../common/utils/stream-response';
import {
  ConfidentialityLevel,
  DocumentStatus,
  Prisma,
} from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { CreateDocumentDto } from './dto/create-document.dto';
import { QueryDocumentDto } from './dto/query-document.dto';
import { UpdateDocumentDto } from './dto/update-document.dto';
import { DocumentPublishHook } from './document-events';
import {
  ARCHIVABLE_STATUSES,
  assertArchivable,
  assertPublishable,
  PUBLISHABLE_STATUSES,
} from './document-status';

/** `storageKey` is internal and never leaves the API. */
const LIST_ARGS = {
  omit: { storageKey: true },
  include: {
    category: { select: { id: true, code: true, name: true } },
    type: { select: { id: true, code: true, name: true } },
    createdBy: { select: { id: true, fullName: true } },
  },
} satisfies Prisma.DocumentDefaultArgs;

const DETAIL_ARGS = {
  omit: { storageKey: true },
  include: {
    ...LIST_ARGS.include,
    updatedBy: { select: { id: true, fullName: true } },
    _count: { select: { bookmarks: true, notifications: true } },
  },
} satisfies Prisma.DocumentDefaultArgs;

export type DocumentListItem = Prisma.DocumentGetPayload<typeof LIST_ARGS>;
type DocumentDetailRow = Prisma.DocumentGetPayload<typeof DETAIL_ARGS>;
export type DocumentDetail = Omit<DocumentDetailRow, '_count'> & {
  bookmarkCount: number;
  notificationCount: number;
};

function toDetail({ _count, ...document }: DocumentDetailRow): DocumentDetail {
  return {
    ...document,
    bookmarkCount: _count.bookmarks,
    notificationCount: _count.notifications,
  };
}

type UpdatableField =
  | 'documentNumber'
  | 'title'
  | 'summary'
  | 'effectiveDate'
  | 'expiryDate'
  | 'categoryId'
  | 'typeId'
  | 'confidentialityLevel';

interface DocumentState {
  documentNumber: string;
  title: string;
  summary: string | null;
  effectiveDate: Date;
  expiryDate: Date | null;
  categoryId: number;
  typeId: number | null;
  confidentialityLevel: ConfidentialityLevel;
  publishedYear: number;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date)
    return a.getTime() === b.getTime();
  return a === b;
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly publishHook: DocumentPublishHook,
  ) {}

  async create(
    dto: CreateDocumentDto,
    file: Express.Multer.File | undefined,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    assertValidPdf(file);
    const upload = file as Express.Multer.File;

    await this.assertCategoryAndType(dto.categoryId, dto.typeId ?? null);
    this.assertDateOrder(dto.effectiveDate, dto.expiryDate ?? null);

    const publishedYear = derivePublishedYear(dto.effectiveDate);
    const fileName = sanitizeFileName(upload.originalname);
    const fileSize = upload.buffer.length;

    const storageKey = await this.storage.putPdf(upload.buffer, publishedYear);
    let created: DocumentDetailRow;
    try {
      created = await this.prisma.document.create({
        data: {
          documentNumber: dto.documentNumber,
          title: dto.title,
          summary: dto.summary ?? null,
          storageKey,
          fileName,
          fileSize,
          mimeType: 'application/pdf',
          publishedYear,
          status: DocumentStatus.DRAFT,
          confidentialityLevel:
            dto.confidentialityLevel ?? ConfidentialityLevel.INTERNAL,
          effectiveDate: dto.effectiveDate,
          expiryDate: dto.expiryDate ?? null,
          categoryId: dto.categoryId,
          typeId: dto.typeId ?? null,
          createdById: actorId,
        },
        ...DETAIL_ARGS,
      });
    } catch (error) {
      await this.discardObject(storageKey);
      throw this.mapUniqueViolation(error, dto.documentNumber);
    }

    await this.audit.logAndWait({
      action: AuditAction.CREATE,
      adminId: actorId,
      documentId: created.id,
      details: {
        documentNumber: created.documentNumber,
        title: created.title,
        fileName,
        fileSize,
      },
      ...meta,
    });
    return toDetail(created);
  }

  async list(
    query: QueryDocumentDto,
  ): Promise<PaginatedResponse<DocumentListItem>> {
    const { page, limit, sortBy, sortOrder } = query;
    const keyword = query.keyword ? escapeLike(query.keyword) : undefined;
    const where: Prisma.DocumentWhereInput = {
      deletedAt: null,
      ...(query.categoryId !== undefined && { categoryId: query.categoryId }),
      ...(query.typeId !== undefined && { typeId: query.typeId }),
      ...(query.publishedYear !== undefined && {
        publishedYear: query.publishedYear,
      }),
      ...(query.status !== undefined && { status: query.status }),
      ...(query.confidentialityLevel !== undefined && {
        confidentialityLevel: query.confidentialityLevel,
      }),
      // `contains` + `insensitive` compiles to ILIKE '%...%', which the
      // pg_trgm GIN indexes serve (TOR 2.2).
      ...(keyword && {
        OR: [
          { title: { contains: keyword, mode: 'insensitive' } },
          { documentNumber: { contains: keyword, mode: 'insensitive' } },
          { summary: { contains: keyword, mode: 'insensitive' } },
        ],
      }),
    };
    const [total, documents] = await Promise.all([
      this.prisma.document.count({ where }),
      this.prisma.document.findMany({
        where,
        ...LIST_ARGS,
        // `id` breaks ties so pages never overlap.
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return paginated(documents, total, page, limit);
  }

  async findOne(id: string): Promise<DocumentDetail> {
    const document = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      ...DETAIL_ARGS,
    });
    if (!document) {
      throw new NotFoundException('Document not found');
    }
    return toDetail(document);
  }

  async update(
    id: string,
    dto: UpdateDocumentDto,
    file: Express.Multer.File | undefined,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    const existing = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }

    const { before, after } = this.diff(existing, dto);
    const resulting: DocumentState = { ...existing, ...after };
    if (file !== undefined) assertValidPdf(file);
    if (Object.keys(after).length === 0 && file === undefined) {
      return this.findOne(id); // nothing changed: no write, no audit
    }

    if (after.categoryId !== undefined || after.typeId !== undefined) {
      await this.assertCategoryAndType(resulting.categoryId, resulting.typeId, {
        categoryChanged: after.categoryId !== undefined,
      });
    }
    this.assertDateOrder(resulting.effectiveDate, resulting.expiryDate);

    const data: Prisma.DocumentUncheckedUpdateInput = {
      ...after,
      updatedById: actorId,
    };
    let newKey: string | undefined;
    let newFileName: string | undefined;
    if (file !== undefined) {
      newFileName = sanitizeFileName(file.originalname);
      newKey = await this.storage.putPdf(file.buffer, resulting.publishedYear);
      data.storageKey = newKey;
      data.fileName = newFileName;
      data.fileSize = file.buffer.length;
    }

    let updated: DocumentDetailRow;
    try {
      updated = await this.prisma.document.update({
        where: { id, deletedAt: null },
        data,
        ...DETAIL_ARGS,
      });
    } catch (error) {
      if (newKey) await this.discardObject(newKey);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Document not found');
      }
      throw this.mapUniqueViolation(error, dto.documentNumber);
    }
    // The row is committed: the old object is garbage now (best effort).
    if (newKey) await this.discardObject(existing.storageKey);

    await this.audit.logAndWait({
      action: AuditAction.UPDATE,
      adminId: actorId,
      documentId: id,
      details: {
        before,
        after,
        ...(newKey && {
          fileReplaced: true,
          oldFileName: existing.fileName,
          newFileName,
        }),
      },
      ...meta,
    });
    return toDetail(updated);
  }

  /** Soft delete; the stored object is kept for audit/legal retention. */
  async remove(id: string, actorId: string, meta: RequestMeta): Promise<void> {
    const existing = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: { documentNumber: true, title: true },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }
    const { count } = await this.prisma.document.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), updatedById: actorId },
    });
    if (count === 0) {
      throw new NotFoundException('Document not found'); // lost a race
    }
    await this.audit.logAndWait({
      action: AuditAction.DELETE,
      adminId: actorId,
      documentId: id,
      details: existing,
      ...meta,
    });
  }

  /**
   * Transition a document from DRAFT or ARCHIVED to PUBLISHED.
   * Atomic conditional update; invokes publishHook without failing the publish.
   */
  async publish(
    id: string,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    const existing = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }
    assertPublishable(existing.status);

    const from = existing.status;
    const { count } = await this.prisma.document.updateMany({
      where: {
        id,
        deletedAt: null,
        status: { in: [...PUBLISHABLE_STATUSES] },
      },
      data: {
        status: DocumentStatus.PUBLISHED,
        updatedById: actorId,
      },
    });

    if (count === 0) {
      const recheck = await this.prisma.document.findFirst({
        where: { id, deletedAt: null },
        select: { status: true },
      });
      if (!recheck) {
        throw new NotFoundException('Document not found');
      }
      assertPublishable(recheck.status);
      throw new ConflictException('Document could not be published');
    }

    await this.audit.logAndWait({
      action: AuditAction.PUBLISH,
      adminId: actorId,
      documentId: id,
      details: { from, to: DocumentStatus.PUBLISHED },
      ...meta,
    });

    const published = await this.findOne(id);

    try {
      await this.publishHook.onPublished(
        {
          id: published.id,
          documentNumber: published.documentNumber,
          title: published.title,
          publishedYear: published.publishedYear,
          categoryName: published.category.name,
          confidentialityLevel: published.confidentialityLevel,
        },
        actorId,
      );
    } catch (error) {
      this.logger.warn(
        `Publish hook failed for document ${id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return published;
  }

  /**
   * Transition a document from PUBLISHED to ARCHIVED.
   * Atomic conditional update; only PUBLISHED documents can be archived.
   */
  async archive(
    id: string,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    const existing = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }
    assertArchivable(existing.status);

    const { count } = await this.prisma.document.updateMany({
      where: {
        id,
        deletedAt: null,
        status: { in: [...ARCHIVABLE_STATUSES] },
      },
      data: {
        status: DocumentStatus.ARCHIVED,
        updatedById: actorId,
      },
    });

    if (count === 0) {
      const recheck = await this.prisma.document.findFirst({
        where: { id, deletedAt: null },
        select: { status: true },
      });
      if (!recheck) {
        throw new NotFoundException('Document not found');
      }
      assertArchivable(recheck.status);
      throw new ConflictException('Document could not be archived');
    }

    await this.audit.logAndWait({
      action: AuditAction.ARCHIVE,
      adminId: actorId,
      documentId: id,
      details: {
        from: DocumentStatus.PUBLISHED,
        to: DocumentStatus.ARCHIVED,
      },
      ...meta,
    });

    return this.findOne(id);
  }

  /** Admin inline preview: any non-deleted document, whatever its status. */
  async streamPreview(
    id: string,
    res: Response,
    rangeHeader: string | undefined,
    actorId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const document = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: { storageKey: true, fileName: true, fileSize: true },
    });
    if (!document) {
      throw new NotFoundException('Document not found');
    }
    const result = await sendPdfStream(res, {
      storage: this.storage,
      key: document.storageKey,
      fileSize: document.fileSize,
      rangeHeader,
      disposition: 'inline',
      fileName: document.fileName,
    });
    // Only the initial request counts as a view; later range fetches of the
    // same viewing session (start > 0) and rejected ranges do not.
    if (result.status !== 416 && (result.start ?? 0) === 0) {
      this.audit.log({
        action: AuditAction.VIEW,
        adminId: actorId,
        documentId: id,
        ...meta,
      });
    }
  }

  /** Category must exist and be active; type must exist, be active and belong to it. */
  private async assertCategoryAndType(
    categoryId: number,
    typeId: number | null,
    options: { categoryChanged?: boolean } = { categoryChanged: true },
  ): Promise<void> {
    if (options.categoryChanged) {
      const category = await this.prisma.documentCategory.findUnique({
        where: { id: categoryId },
        select: { isActive: true },
      });
      if (!category || !category.isActive) {
        throw new BadRequestException('Category does not exist or is inactive');
      }
    }
    if (typeId === null) return;
    const type = await this.prisma.documentType.findUnique({
      where: { id: typeId },
      select: { isActive: true, categoryId: true },
    });
    if (!type || !type.isActive) {
      throw new BadRequestException(
        'Document type does not exist or is inactive',
      );
    }
    if (type.categoryId !== categoryId) {
      throw new BadRequestException(
        'Document type does not belong to the selected category',
      );
    }
  }

  private assertDateOrder(effectiveDate: Date, expiryDate: Date | null): void {
    if (expiryDate && expiryDate.getTime() < effectiveDate.getTime()) {
      throw new BadRequestException(
        'expiryDate must not be earlier than effectiveDate',
      );
    }
  }

  /** Changed metadata only: `before`/`after` maps, `after` doubles as update data. */
  private diff(
    current: DocumentState,
    dto: UpdateDocumentDto,
  ): {
    before: Record<string, unknown>;
    after: Partial<DocumentState>;
  } {
    const fields: UpdatableField[] = [
      'documentNumber',
      'title',
      'summary',
      'effectiveDate',
      'expiryDate',
      'categoryId',
      'typeId',
      'confidentialityLevel',
    ];
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const field of fields) {
      const requested = dto[field];
      if (requested !== undefined && !sameValue(requested, current[field])) {
        before[field] = current[field];
        after[field] = requested;
      }
    }
    if (after.effectiveDate instanceof Date) {
      const year = derivePublishedYear(after.effectiveDate);
      if (year !== current.publishedYear) {
        before.publishedYear = current.publishedYear;
        after.publishedYear = year;
      }
    }
    return { before, after: after };
  }

  private async discardObject(key: string): Promise<void> {
    try {
      await this.storage.deleteObject(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete storage object ${key}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private mapUniqueViolation(error: unknown, documentNumber?: string): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException(
        documentNumber
          ? `Document number "${documentNumber}" is already in use`
          : 'Document number is already in use',
      );
    }
    return error;
  }
}
