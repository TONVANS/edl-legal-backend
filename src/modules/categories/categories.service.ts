import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { RequestMeta } from '../../common/utils/request-meta';
import {
  DocumentCategory,
  DocumentType,
  Prisma,
} from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateDocumentTypeDto } from './dto/create-document-type.dto';
import { ListCategoriesQueryDto } from './dto/list-categories-query.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { UpdateDocumentTypeDto } from './dto/update-document-type.dto';

export type CategoryWithTypes = DocumentCategory & { types: DocumentType[] };
export type CategoryListItem = CategoryWithTypes & { documentCount: number };

type UpdatableField = 'name' | 'description' | 'isActive';
const UPDATABLE_FIELDS: readonly UpdatableField[] = [
  'name',
  'description',
  'isActive',
];

const TYPES_BY_ID = { orderBy: { id: 'asc' } } as const;

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListCategoriesQueryDto): Promise<CategoryListItem[]> {
    const includeInactive = query.includeInactive ?? true;
    const categories = await this.prisma.documentCategory.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { id: 'asc' },
      include: {
        types: TYPES_BY_ID,
        _count: { select: { documents: { where: { deletedAt: null } } } },
      },
    });
    return categories.map(({ _count, ...category }) => ({
      ...category,
      documentCount: _count.documents,
    }));
  }

  async findOne(id: number): Promise<CategoryWithTypes> {
    const category = await this.prisma.documentCategory.findUnique({
      where: { id },
      include: { types: TYPES_BY_ID },
    });
    if (!category) {
      throw new NotFoundException('Category not found');
    }
    return category;
  }

  async create(
    dto: CreateCategoryDto,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentCategory> {
    let category;
    try {
      category = await this.prisma.documentCategory.create({
        data: {
          code: dto.code,
          name: dto.name,
          description: dto.description || null,
        },
      });
    } catch (error) {
      throw this.mapUniqueViolation(error, dto.code);
    }
    await this.audit.logAndWait({
      action: AuditAction.CATEGORY_CREATE,
      adminId: actorId,
      details: {
        categoryId: category.id,
        code: category.code,
        name: category.name,
      },
      ...meta,
    });
    return category;
  }

  async update(
    id: number,
    dto: UpdateCategoryDto,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentCategory> {
    const existing = await this.prisma.documentCategory.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Category not found');
    }
    const { before, after } = this.diff(existing, dto);
    if (Object.keys(after).length === 0) {
      return existing; // nothing changed: no write, no audit
    }
    const category = await this.prisma.documentCategory.update({
      where: { id },
      data: after,
    });
    await this.audit.logAndWait({
      action: AuditAction.CATEGORY_UPDATE,
      adminId: actorId,
      details: { categoryId: id, before, after },
      ...meta,
    });
    return category;
  }

  async createType(
    categoryId: number,
    dto: CreateDocumentTypeDto,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentType> {
    // Categories are never deleted, so check-then-create cannot race.
    const category = await this.prisma.documentCategory.findUnique({
      where: { id: categoryId },
      select: { id: true },
    });
    if (!category) {
      throw new NotFoundException('Category not found');
    }
    let type;
    try {
      type = await this.prisma.documentType.create({
        data: {
          code: dto.code,
          name: dto.name,
          description: dto.description || null,
          categoryId,
        },
      });
    } catch (error) {
      throw this.mapUniqueViolation(error, dto.code);
    }
    await this.audit.logAndWait({
      action: AuditAction.CATEGORY_CREATE,
      adminId: actorId,
      details: {
        typeId: type.id,
        categoryId,
        code: type.code,
        name: type.name,
        kind: 'type',
      },
      ...meta,
    });
    return type;
  }

  async updateType(
    id: number,
    dto: UpdateDocumentTypeDto,
    actorId: string,
    meta: RequestMeta,
  ): Promise<DocumentType> {
    const existing = await this.prisma.documentType.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Document type not found');
    }
    const { before, after } = this.diff(existing, dto);
    if (Object.keys(after).length === 0) {
      return existing;
    }
    const type = await this.prisma.documentType.update({
      where: { id },
      data: after,
    });
    await this.audit.logAndWait({
      action: AuditAction.CATEGORY_UPDATE,
      adminId: actorId,
      details: { typeId: id, kind: 'type', before, after },
      ...meta,
    });
    return type;
  }

  async deleteType(
    id: number,
    actorId: string,
    meta: RequestMeta,
  ): Promise<void> {
    // The documents FK is ON DELETE SET NULL, so the database would silently
    // detach documents instead of refusing: the check must happen here. The
    // type row is locked first (conflicts with the FOR KEY SHARE lock a
    // concurrent document insert/update takes on it), so a document cannot
    // start referencing the type between the count and the delete.
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM document_types WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) {
        throw new NotFoundException('Document type not found');
      }
      // Soft-deleted documents count: they still reference the type.
      const references = await tx.document.count({ where: { typeId: id } });
      if (references > 0) {
        throw new ConflictException(
          `Document type is referenced by ${references} document(s) and cannot be deleted; deactivate it instead (PATCH isActive=false)`,
        );
      }
      await tx.documentType.delete({ where: { id } });
    });
    await this.audit.logAndWait({
      action: AuditAction.CATEGORY_UPDATE,
      adminId: actorId,
      details: { typeId: id, deleted: true },
      ...meta,
    });
  }

  /** Changed fields only, as `before` / `after` maps (`after` is also the update data). */
  private diff(
    current: Pick<DocumentCategory, UpdatableField>,
    dto: UpdateCategoryDto,
  ): {
    before: Record<string, unknown>;
    after: Partial<Pick<DocumentCategory, UpdatableField>>;
  } {
    const requested: Partial<Pick<DocumentCategory, UpdatableField>> = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && {
        description: dto.description || null,
      }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    };
    const before: Record<string, unknown> = {};
    const after: Partial<Pick<DocumentCategory, UpdatableField>> = {};
    for (const field of UPDATABLE_FIELDS) {
      if (
        requested[field] !== undefined &&
        requested[field] !== current[field]
      ) {
        before[field] = current[field];
        Object.assign(after, { [field]: requested[field] });
      }
    }
    return { before, after };
  }

  private mapUniqueViolation(error: unknown, code: string): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException(`Code "${code}" is already in use`);
    }
    return error;
  }
}
