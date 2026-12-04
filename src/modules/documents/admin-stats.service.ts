import { Injectable } from '@nestjs/common';
import {
  ConfidentialityLevel,
  DocumentStatus,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AdminStats {
  totals: {
    all: number;
    draft: number;
    published: number;
    superseded: number;
  };
  byCategory: {
    categoryId: number;
    code: string;
    name: string;
    count: number;
  }[];
  byYear: { year: number; count: number }[];
  byConfidentiality: { level: ConfidentialityLevel; count: number }[];
  topViewed: {
    id: string;
    documentNumber: string;
    title: string;
    viewCount: number;
    downloadCount: number;
  }[];
  recentUploads: {
    id: string;
    documentNumber: string;
    title: string;
    status: DocumentStatus;
    createdAt: Date;
  }[];
}

const NOT_DELETED = { deletedAt: null };

@Injectable()
export class AdminStatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Dashboard figures; all counts exclude soft-deleted documents. */
  async getStats(): Promise<AdminStats> {
    const [byStatus, byCategory, categories, byYear, byLevel, top, recent] =
      await Promise.all([
        this.prisma.document.groupBy({
          by: ['status'],
          where: NOT_DELETED,
          _count: { _all: true },
        }),
        this.prisma.document.groupBy({
          by: ['categoryId'],
          where: NOT_DELETED,
          _count: { _all: true },
        }),
        this.prisma.documentCategory.findMany({
          select: { id: true, code: true, name: true },
          orderBy: { id: 'asc' },
        }),
        this.prisma.document.groupBy({
          by: ['publishedYear'],
          where: NOT_DELETED,
          _count: { _all: true },
          orderBy: { publishedYear: 'desc' },
        }),
        this.prisma.document.groupBy({
          by: ['confidentialityLevel'],
          where: NOT_DELETED,
          _count: { _all: true },
        }),
        this.prisma.document.findMany({
          where: NOT_DELETED,
          select: {
            id: true,
            documentNumber: true,
            title: true,
            viewCount: true,
            downloadCount: true,
          },
          orderBy: [{ viewCount: 'desc' }, { createdAt: 'desc' }],
          take: 5,
        }),
        this.prisma.document.findMany({
          where: NOT_DELETED,
          select: {
            id: true,
            documentNumber: true,
            title: true,
            status: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: 5,
        }),
      ]);

    const statusCount = (status: DocumentStatus) =>
      byStatus.find((row) => row.status === status)?._count._all ?? 0;
    const draft = statusCount(DocumentStatus.DRAFT);
    const published = statusCount(DocumentStatus.PUBLISHED);
    const superseded = statusCount(DocumentStatus.SUPERSEDED);

    const categoryCounts = new Map(
      byCategory.map((row) => [row.categoryId, row._count._all]),
    );
    const levelCounts = new Map(
      byLevel.map((row) => [row.confidentialityLevel, row._count._all]),
    );

    return {
      totals: {
        all: draft + published + superseded,
        draft,
        published,
        superseded,
      },
      // Every category is listed (zero included) so the dashboard is stable.
      byCategory: categories.map((category) => ({
        categoryId: category.id,
        code: category.code,
        name: category.name,
        count: categoryCounts.get(category.id) ?? 0,
      })),
      byYear: byYear.map((row) => ({
        year: row.publishedYear,
        count: row._count._all,
      })),
      byConfidentiality: Object.values(ConfidentialityLevel).map((level) => ({
        level,
        count: levelCounts.get(level) ?? 0,
      })),
      topViewed: top,
      recentUploads: recent,
    };
  }
}
