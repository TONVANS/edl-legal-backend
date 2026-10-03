import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BookmarksService } from './bookmarks.service';

describe('BookmarksService', () => {
  let service: BookmarksService;
  let count: jest.Mock;
  let findMany: jest.Mock;
  let findFirst: jest.Mock;
  let upsert: jest.Mock;
  let deleteMany: jest.Mock;

  const sampleBookmark = {
    employeeId: 'emp-uuid-1',
    documentId: 'd3b07384-d113-4944-9c8e-aa1234567890',
    createdAt: new Date('2026-02-01T10:00:00Z'),
    document: {
      id: 'd3b07384-d113-4944-9c8e-aa1234567890',
      documentNumber: '0001/EDL.HR',
      title: 'Conduct Policy',
      summary: 'Summary text',
      publishedYear: 2026,
      effectiveDate: new Date('2026-01-01'),
      fileName: 'policy.pdf',
      fileSize: 1024,
      viewCount: 10,
      category: { id: 1, code: 'REGULATION', name: 'Regulations' },
      type: null,
    },
  };

  beforeEach(() => {
    count = jest.fn().mockResolvedValue(1);
    findMany = jest.fn().mockResolvedValue([sampleBookmark]);
    findFirst = jest.fn();
    upsert = jest.fn().mockResolvedValue(sampleBookmark);
    deleteMany = jest.fn().mockResolvedValue({ count: 1 });

    const prisma = {
      bookmark: { count, findMany, upsert, deleteMany },
      document: { findFirst },
    } as unknown as PrismaService;

    service = new BookmarksService(prisma);
  });

  describe('listBookmarks', () => {
    it('returns only visible bookmarked documents with isBookmarked and bookmarkedAt', async () => {
      const result = await service.listBookmarks('emp-uuid-1', {
        page: 1,
        limit: 10,
      });

      expect(count).toHaveBeenCalledTimes(1);
      const [countArg] = count.mock.calls[0] as [
        { where: { employeeId: string; document: unknown } },
      ];
      expect(countArg.where.employeeId).toBe('emp-uuid-1');
      expect(countArg.where.document).toBeDefined();

      expect(result.data).toHaveLength(1);
      expect(result.data[0].id).toBe(sampleBookmark.document.id);
      expect(result.data[0].isBookmarked).toBe(true);
      expect(result.data[0].bookmarkedAt).toEqual(sampleBookmark.createdAt);
      expect(result.meta).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });
    });
  });

  describe('addBookmark', () => {
    it('verifies document visibility and upserts bookmark', async () => {
      findFirst.mockResolvedValue({ id: sampleBookmark.documentId });

      const result = await service.addBookmark(
        'emp-uuid-1',
        sampleBookmark.documentId,
      );

      expect(findFirst).toHaveBeenCalledTimes(1);
      const [findFirstArg] = findFirst.mock.calls[0] as [
        { where: { id: string }; select: unknown },
      ];
      expect(findFirstArg.where.id).toBe(sampleBookmark.documentId);
      expect(findFirstArg.select).toBeDefined();

      expect(upsert).toHaveBeenCalledWith({
        where: {
          employeeId_documentId: {
            employeeId: 'emp-uuid-1',
            documentId: sampleBookmark.documentId,
          },
        },
        create: {
          employeeId: 'emp-uuid-1',
          documentId: sampleBookmark.documentId,
        },
        update: {},
      });

      expect(result).toEqual({ success: true });
    });

    it('throws NotFoundException if document is not visible or non-existent', async () => {
      findFirst.mockResolvedValue(null);

      await expect(
        service.addBookmark('emp-uuid-1', 'non-existent-or-hidden-id'),
      ).rejects.toThrow(NotFoundException);

      expect(upsert).not.toHaveBeenCalled();
    });
  });

  describe('removeBookmark', () => {
    it('idempotently deletes bookmark record', async () => {
      const result = await service.removeBookmark(
        'emp-uuid-1',
        sampleBookmark.documentId,
      );

      expect(deleteMany).toHaveBeenCalledWith({
        where: {
          employeeId: 'emp-uuid-1',
          documentId: sampleBookmark.documentId,
        },
      });

      expect(result).toEqual({ success: true });
    });
  });
});
