import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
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
import { CreateRevisionDto } from './dto/create-revision.dto';
import { QueryDocumentDto } from './dto/query-document.dto';
import { UpdateDocumentDto } from './dto/update-document.dto';
import { DocumentPublishHook } from './document-events';
import { assertPublishable, PUBLISHABLE_STATUSES } from './document-status';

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

/** One row of a version history: enough to list and open each version. */
const VERSION_SELECT = {
  id: true,
  documentNumber: true,
  title: true,
  versionNo: true,
  status: true,
  confidentialityLevel: true,
  effectiveDate: true,
  expiryDate: true,
  publishedYear: true,
  changeSummary: true,
  fileName: true,
  fileSize: true,
  createdAt: true,
} satisfies Prisma.DocumentSelect;

export type DocumentVersionItem = Prisma.DocumentGetPayload<{
  select: typeof VERSION_SELECT;
}>;

type UpdatableField =
  | 'documentNumber'
  | 'title'
  | 'summary'
  | 'changeSummary'
  | 'effectiveDate'
  | 'expiryDate'
  | 'categoryId'
  | 'typeId'
  | 'confidentialityLevel';

interface DocumentState {
  documentNumber: string;
  title: string;
  summary: string | null;
  changeSummary: string | null;
  effectiveDate: Date;
  expiryDate: Date | null;
  categoryId: number;
  typeId: number | null;
  confidentialityLevel: ConfidentialityLevel;
  publishedYear: number;
}

/** Thrown inside the publish transaction when the conditional update lost a race. */
class PublishRaceLost extends Error {}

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
    // A new document starts its own series: version 1, seriesId = its own id.
    const id = randomUUID();
    let created: DocumentDetailRow;
    try {
      created = await this.prisma.document.create({
        data: {
          id,
          seriesId: id,
          versionNo: 1,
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

  /**
   * Create the next version of a regulation as a DRAFT. Only the version in
   * force (PUBLISHED) can be revised, and a series holds at most one pending
   * draft revision. Unspecified metadata is copied from the source, except
   * expiryDate (a new version starts without one). The source stays in force
   * until the revision is published.
   */
  async createRevision(
    sourceId: string,
    dto: CreateRevisionDto,
    file: Express.Multer.File | undefined,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    const source = await this.prisma.document.findFirst({
      where: { id: sourceId, deletedAt: null },
    });
    if (!source) {
      throw new NotFoundException('Document not found');
    }
    if (source.status !== DocumentStatus.PUBLISHED) {
      throw new ConflictException(
        'Only the version in force (PUBLISHED) can be revised',
      );
    }
    const pending = await this.prisma.document.findFirst({
      where: {
        seriesId: source.seriesId,
        status: DocumentStatus.DRAFT,
        deletedAt: null,
      },
      select: { documentNumber: true },
    });
    if (pending) {
      throw new ConflictException(
        `A draft revision (${pending.documentNumber}) already exists for this document`,
      );
    }

    assertValidPdf(file);
    const upload = file as Express.Multer.File;

    const categoryId = dto.categoryId ?? source.categoryId;
    // A new category invalidates the copied type unless one is given.
    const typeId =
      dto.typeId !== undefined
        ? dto.typeId
        : dto.categoryId !== undefined
          ? null
          : source.typeId;
    await this.assertCategoryAndType(categoryId, typeId);
    const expiryDate = dto.expiryDate ?? null;
    this.assertDateOrder(dto.effectiveDate, expiryDate);

    // Deleted versions keep their number, so the next one never reuses it.
    const { _max } = await this.prisma.document.aggregate({
      where: { seriesId: source.seriesId },
      _max: { versionNo: true },
    });
    const versionNo = (_max.versionNo ?? source.versionNo) + 1;

    const publishedYear = derivePublishedYear(dto.effectiveDate);
    const fileName = sanitizeFileName(upload.originalname);
    const fileSize = upload.buffer.length;
    const storageKey = await this.storage.putPdf(upload.buffer, publishedYear);

    let created: DocumentDetailRow;
    try {
      created = await this.prisma.document.create({
        data: {
          seriesId: source.seriesId,
          versionNo,
          changeSummary: dto.changeSummary ?? null,
          documentNumber: dto.documentNumber,
          title: dto.title ?? source.title,
          summary: dto.summary ?? source.summary,
          storageKey,
          fileName,
          fileSize,
          mimeType: 'application/pdf',
          publishedYear,
          status: DocumentStatus.DRAFT,
          confidentialityLevel:
            dto.confidentialityLevel ?? source.confidentialityLevel,
          effectiveDate: dto.effectiveDate,
          expiryDate,
          categoryId,
          typeId,
          createdById: actorId,
        },
        ...DETAIL_ARGS,
      });
    } catch (error) {
      await this.discardObject(storageKey);
      if (await this.isConcurrentRevision(error, dto.documentNumber)) {
        throw new ConflictException(
          'Another revision of this document was created at the same time',
        );
      }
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
        revisionOf: source.id,
        versionNo,
      },
      ...meta,
    });
    return toDetail(created);
  }

  /** Every non-deleted version of the document's series, newest first. */
  async listVersions(id: string): Promise<DocumentVersionItem[]> {
    const document = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: { seriesId: true },
    });
    if (!document) {
      throw new NotFoundException('Document not found');
    }
    return this.prisma.document.findMany({
      where: { seriesId: document.seriesId, deletedAt: null },
      orderBy: { versionNo: 'desc' },
      select: VERSION_SELECT,
    });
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

    if (file !== undefined && existing.status !== DocumentStatus.DRAFT) {
      // A published PDF is the legal record of that version: keep it.
      throw new ConflictException(
        'The PDF of a published document cannot be replaced; create a revision instead',
      );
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
    // The row is committed and it was a never-published draft, so the old
    // object is garbage now (best effort).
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

  /**
   * Soft delete the row (audit history, bookmarks and the documentNumber
   * stay referenced) and delete the stored PDF from storage.
   */
  async remove(id: string, actorId: string, meta: RequestMeta): Promise<void> {
    const existing = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: { documentNumber: true, title: true, storageKey: true },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }
    const { storageKey, ...details } = existing;
    const { count } = await this.prisma.document.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), updatedById: actorId },
    });
    if (count === 0) {
      throw new NotFoundException('Document not found'); // lost a race
    }
    // The row is committed as deleted, so the object is unreachable (best effort).
    await this.discardObject(storageKey);
    await this.audit.logAndWait({
      action: AuditAction.DELETE,
      adminId: actorId,
      documentId: id,
      details,
      ...meta,
    });
  }

  /**
   * Transition a document from DRAFT or SUPERSEDED to PUBLISHED.
   * Older PUBLISHED versions of the same series become SUPERSEDED in the same
   * transaction; publishing is refused while a newer version is in force.
   * A partial unique index (one PUBLISHED per series) keeps this race-free.
   * Invokes publishHook without failing the publish.
   */
  async publish(
    id: string,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    const existing = await this.findForTransition(id);
    assertPublishable(existing.status);
    await this.assertNoNewerVersionInForce(existing);
    return this.putInForce(
      existing,
      {
        allowedFrom: PUBLISHABLE_STATUSES,
        assertFrom: assertPublishable,
        action: AuditAction.PUBLISH,
      },
      actorId,
      meta,
    );
  }

  private async findForTransition(id: string) {
    const existing = await this.prisma.document.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        status: true,
        seriesId: true,
        versionNo: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }
    return existing;
  }

  /**
   * Make `existing` the version in force. Older PUBLISHED versions of the
   * series become SUPERSEDED in the same transaction.
   */
  private async putInForce(
    existing: {
      id: string;
      status: DocumentStatus;
      seriesId: string;
      versionNo: number;
    },
    transition: {
      allowedFrom: readonly DocumentStatus[];
      assertFrom: (status: DocumentStatus) => void;
      action: AuditAction;
    },
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentDetail> {
    const { id } = existing;
    const from = existing.status;
    let superseded: { id: string }[];
    try {
      superseded = await this.prisma.$transaction(async (tx) => {
        const older = await tx.document.findMany({
          where: {
            seriesId: existing.seriesId,
            versionNo: { lt: existing.versionNo },
            status: DocumentStatus.PUBLISHED,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (older.length > 0) {
          await tx.document.updateMany({
            where: { id: { in: older.map((doc) => doc.id) } },
            data: { status: DocumentStatus.SUPERSEDED, updatedById: actorId },
          });
        }
        const { count } = await tx.document.updateMany({
          where: {
            id,
            deletedAt: null,
            status: { in: [...transition.allowedFrom] },
          },
          data: {
            status: DocumentStatus.PUBLISHED,
            updatedById: actorId,
          },
        });
        if (count === 0) {
          throw new PublishRaceLost();
        }
        return older;
      });
    } catch (error) {
      if (error instanceof PublishRaceLost) {
        const recheck = await this.prisma.document.findFirst({
          where: { id, deletedAt: null },
          select: { status: true },
        });
        if (!recheck) {
          throw new NotFoundException('Document not found');
        }
        transition.assertFrom(recheck.status);
        throw new ConflictException('Document could not be published');
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // A newer version was published concurrently.
        throw new ConflictException(
          'A newer version of this document is already in force',
        );
      }
      throw error;
    }

    await this.audit.logAndWait({
      action: transition.action,
      adminId: actorId,
      documentId: id,
      details: { from, to: DocumentStatus.PUBLISHED },
      ...meta,
    });
    for (const old of superseded) {
      await this.audit.logAndWait({
        action: AuditAction.SUPERSEDE,
        adminId: actorId,
        documentId: old.id,
        details: {
          from: DocumentStatus.PUBLISHED,
          to: DocumentStatus.SUPERSEDED,
          supersededBy: id,
        },
        ...meta,
      });
    }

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
          seriesId: published.seriesId,
          versionNo: published.versionNo,
          previousStatus: from,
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
      'changeSummary',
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

  private findNewerVersionInForce(document: {
    seriesId: string;
    versionNo: number;
  }) {
    return this.prisma.document.findFirst({
      where: {
        seriesId: document.seriesId,
        versionNo: { gt: document.versionNo },
        status: DocumentStatus.PUBLISHED,
        deletedAt: null,
      },
      select: { documentNumber: true },
    });
  }

  /** Publishing an old version is refused while a newer one is in force. */
  private async assertNoNewerVersionInForce(document: {
    seriesId: string;
    versionNo: number;
  }): Promise<void> {
    const newer = await this.findNewerVersionInForce(document);
    if (newer) {
      throw new ConflictException(
        `A newer version of this document (${newer.documentNumber}) is in force`,
      );
    }
  }

  /**
   * A unique violation on revision create that is not about the document
   * number came from (seriesId, versionNo): a concurrent revision won.
   */
  private async isConcurrentRevision(
    error: unknown,
    documentNumber: string,
  ): Promise<boolean> {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== 'P2002'
    ) {
      return false;
    }
    const clash = await this.prisma.document.findUnique({
      where: { documentNumber },
      select: { id: true },
    });
    return clash === null;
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
