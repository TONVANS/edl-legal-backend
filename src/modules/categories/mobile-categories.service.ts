import { Injectable } from '@nestjs/common';
import { MOBILE_VISIBLE_DOCUMENT_WHERE } from '../../common/utils/mobile-visibility';
import { PrismaService } from '../prisma/prisma.service';

export interface MobileCategoryView {
  id: number;
  code: string;
  name: string;
  description: string | null;
  documentCount: number;
  types: { id: number; code: string; name: string }[];
}

@Injectable()
export class MobileCategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<MobileCategoryView[]> {
    // One query: the filtered relation count is computed in SQL per category.
    const categories = await this.prisma.documentCategory.findMany({
      where: { isActive: true },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        types: {
          where: { isActive: true },
          orderBy: { id: 'asc' },
          select: { id: true, code: true, name: true },
        },
        _count: {
          select: { documents: { where: MOBILE_VISIBLE_DOCUMENT_WHERE } },
        },
      },
    });
    return categories.map(({ _count, ...category }) => ({
      ...category,
      documentCount: _count.documents,
    }));
  }
}
