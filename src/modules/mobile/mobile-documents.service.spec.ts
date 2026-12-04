import { NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import {
  MOBILE_CURRENT_DOCUMENT_WHERE,
  MOBILE_VISIBLE_DOCUMENT_WHERE,
} from '../../common/utils/mobile-visibility';
import * as streamResponse from '../../common/utils/stream-response';
import {
  ConfidentialityLevel,
  DocumentStatus,
} from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { MobileDocumentsService } from './mobile-documents.service';

describe('MobileDocumentsService', () => {
  let service: MobileDocumentsService;
  let count: jest.Mock;
  let findMany: jest.Mock;
  let findFirst: jest.Mock;
  let update: jest.Mock;
  let auditLog: jest.Mock;
  let storage: StorageService;

  const mockMeta = {
    ipAddress: '10.0.0.1',
    userAgent: 'EDL-Mobile/1.0',
  };

  const sampleDoc = {
    id: 'd3b07384-d113-4944-9c8e-aa1234567890',
    documentNumber: '0001/EDL.HR',
    title: 'Employee Conduct Regulation',
    summary: 'Regulation overview',
    publishedYear: 2026,
    effectiveDate: new Date('2026-01-01'),
    expiryDate: null,
    fileName: 'conduct.pdf',
    fileSize: 1024,
    storageKey: 'documents/2026/conduct.pdf',
    viewCount: 5,
    downloadCount: 2,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    category: { id: 1, code: 'REGULATION', name: 'Regulations' },
    type: null,
    bookmarks: [{ createdAt: new Date() }],
  };

  beforeEach(() => {
    count = jest.fn().mockResolvedValue(1);
    findMany = jest.fn().mockResolvedValue([sampleDoc]);
    findFirst = jest.fn();
    update = jest.fn().mockReturnValue({ catch: jest.fn() });
    auditLog = jest.fn();

    const prisma = {
      document: { count, findMany, findFirst, update },
    } as unknown as PrismaService;

    storage = {
      putPdf: jest.fn(),
      getObjectStream: jest.fn(),
      deleteObject: jest.fn(),
    };

    const audit = {
      log: auditLog,
      logAndWait: jest.fn(),
      flush: jest.fn(),
    } as unknown as AuditService;

    service = new MobileDocumentsService(prisma, storage, audit);
  });

  describe('searchPublishedDocuments', () => {
    it('applies mobile visibility filter and computes isBookmarked correctly', async () => {
      const result = await service.searchPublishedDocuments(
        { page: 1, limit: 10 },
        'emp-uuid-1',
      );

      expect(count).toHaveBeenCalledTimes(1);
      const [countArg] = count.mock.calls[0] as [
        {
          where: {
            AND: [
              {
                status: DocumentStatus;
                deletedAt: null;
                confidentialityLevel: { in: ConfidentialityLevel[] };
              },
            ];
          };
        },
      ];
      const [visibility] = countArg.where.AND;
      expect(visibility.status).toBe(DocumentStatus.PUBLISHED);
      expect(visibility.deletedAt).toBeNull();
      expect(visibility.confidentialityLevel.in).toContain(
        ConfidentialityLevel.PUBLIC,
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].isBookmarked).toBe(true);
      expect(result.data[0].id).toBe(sampleDoc.id);
      expect(result.meta).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });
    });

    it('escapes search keywords and filters across title, documentNumber, summary', async () => {
      await service.searchPublishedDocuments(
        {
          keyword: '100%_test',
          categoryId: 2,
          publishedYear: 2026,
          page: 1,
          limit: 20,
        },
        'emp-uuid-1',
      );

      expect(findMany).toHaveBeenCalledTimes(1);
      const [findManyArg] = findMany.mock.calls[0] as [
        {
          where: {
            AND: [
              unknown,
              { categoryId: number; publishedYear: number },
              { OR: { title: { contains: string } }[] },
            ];
          };
        },
      ];
      const [, filters, search] = findManyArg.where.AND;
      expect(filters.categoryId).toBe(2);
      expect(filters.publishedYear).toBe(2026);
      expect(search.OR[0].title.contains).toBe('100\\%\\_test');
    });

    it('keeps the visibility fragment intact as its own AND clause when searching by keyword', async () => {
      await service.searchPublishedDocuments(
        { keyword: 'Safety', page: 1, limit: 20 },
        'emp-uuid-1',
      );

      const [countArg] = count.mock.calls[0] as [{ where: { AND: unknown[] } }];
      const [findManyArg] = findMany.mock.calls[0] as [
        { where: { AND: unknown[] } },
      ];
      for (const where of [countArg.where, findManyArg.where]) {
        // Passed by reference, never merged, so no keyword key can overwrite it
        expect(where.AND).toContain(MOBILE_CURRENT_DOCUMENT_WHERE);
        expect(Object.keys(where)).toEqual(['AND']);
      }
    });

    it('widens to superseded versions only when asked', async () => {
      await service.searchPublishedDocuments(
        { includeSuperseded: true, page: 1, limit: 20 },
        'emp-uuid-1',
      );

      const [countArg] = count.mock.calls[0] as [{ where: { AND: unknown[] } }];
      expect(countArg.where.AND[0]).toBe(MOBILE_VISIBLE_DOCUMENT_WHERE);
    });
  });

  describe('getDocumentDetail', () => {
    it('returns detail, increments viewCount, and logs VIEW audit', async () => {
      findFirst.mockResolvedValue(sampleDoc);

      const result = await service.getDocumentDetail(
        sampleDoc.id,
        'emp-uuid-1',
        mockMeta,
      );

      expect(findFirst).toHaveBeenCalledTimes(1);
      const [findFirstArg] = findFirst.mock.calls[0] as [
        {
          where: {
            id: string;
            status: { in: DocumentStatus[] };
            deletedAt: null;
          };
          select: unknown;
        },
      ];
      expect(findFirstArg.where.id).toBe(sampleDoc.id);
      expect(findFirstArg.where.status.in).toEqual([
        DocumentStatus.PUBLISHED,
        DocumentStatus.SUPERSEDED,
      ]);
      expect(findFirstArg.where.deletedAt).toBeNull();
      expect(findFirstArg.select).toBeDefined();

      expect(update).toHaveBeenCalledWith({
        where: { id: sampleDoc.id },
        data: { viewCount: { increment: 1 } },
      });

      expect(auditLog).toHaveBeenCalledWith({
        action: AuditAction.VIEW,
        employeeId: 'emp-uuid-1',
        documentId: sampleDoc.id,
        ...mockMeta,
      });

      expect(result.viewCount).toBe(6);
      expect(result.isBookmarked).toBe(true);
    });

    it('throws NotFoundException when document is not visible or missing', async () => {
      findFirst.mockResolvedValue(null);

      await expect(
        service.getDocumentDetail(sampleDoc.id, 'emp-uuid-1', mockMeta),
      ).rejects.toThrow(NotFoundException);

      expect(update).not.toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });
  });

  describe('streamPdf', () => {
    it('streams PDF and logs STREAM audit for initial request (start === 0)', async () => {
      findFirst.mockResolvedValue({
        storageKey: sampleDoc.storageKey,
        fileName: sampleDoc.fileName,
        fileSize: sampleDoc.fileSize,
      });

      jest.spyOn(streamResponse, 'sendPdfStream').mockResolvedValue({
        status: 200,
        start: 0,
      });

      const res = {} as Response;
      await service.streamPdf(
        sampleDoc.id,
        'emp-uuid-1',
        undefined,
        res,
        mockMeta,
      );

      expect(auditLog).toHaveBeenCalledWith({
        action: AuditAction.STREAM,
        employeeId: 'emp-uuid-1',
        documentId: sampleDoc.id,
        ...mockMeta,
      });
    });

    it('does not log STREAM audit for subsequent chunk range (start > 0)', async () => {
      findFirst.mockResolvedValue({
        storageKey: sampleDoc.storageKey,
        fileName: sampleDoc.fileName,
        fileSize: sampleDoc.fileSize,
      });

      jest.spyOn(streamResponse, 'sendPdfStream').mockResolvedValue({
        status: 206,
        start: 500,
      });

      const res = {} as Response;
      await service.streamPdf(
        sampleDoc.id,
        'emp-uuid-1',
        'bytes=500-1000',
        res,
        mockMeta,
      );

      expect(auditLog).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when streaming unavailable document', async () => {
      findFirst.mockResolvedValue(null);
      const res = {} as Response;

      await expect(
        service.streamPdf(sampleDoc.id, 'emp-uuid-1', undefined, res, mockMeta),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('downloadPdf', () => {
    it('downloads PDF, increments downloadCount, and logs DOWNLOAD audit', async () => {
      findFirst.mockResolvedValue({
        storageKey: sampleDoc.storageKey,
        fileName: sampleDoc.fileName,
        fileSize: sampleDoc.fileSize,
      });

      jest.spyOn(streamResponse, 'sendPdfStream').mockResolvedValue({
        status: 200,
        start: 0,
      });

      const res = {} as Response;
      await service.downloadPdf(sampleDoc.id, 'emp-uuid-1', res, mockMeta);

      expect(update).toHaveBeenCalledWith({
        where: { id: sampleDoc.id },
        data: { downloadCount: { increment: 1 } },
      });

      expect(auditLog).toHaveBeenCalledWith({
        action: AuditAction.DOWNLOAD,
        employeeId: 'emp-uuid-1',
        documentId: sampleDoc.id,
        ...mockMeta,
      });
    });

    it('throws NotFoundException when downloading unavailable document', async () => {
      findFirst.mockResolvedValue(null);
      const res = {} as Response;

      await expect(
        service.downloadPdf(sampleDoc.id, 'emp-uuid-1', res, mockMeta),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
