import { ConflictException } from '@nestjs/common';
import { DocumentStatus } from '../../generated/prisma/client';
import {
  ARCHIVABLE_STATUSES,
  assertArchivable,
  assertPublishable,
  PUBLISHABLE_STATUSES,
} from './document-status';

describe('document-status', () => {
  describe('assertPublishable', () => {
    it('allows DRAFT and ARCHIVED', () => {
      expect(() => assertPublishable(DocumentStatus.DRAFT)).not.toThrow();
      expect(() => assertPublishable(DocumentStatus.ARCHIVED)).not.toThrow();
      expect(PUBLISHABLE_STATUSES).toEqual([
        DocumentStatus.DRAFT,
        DocumentStatus.ARCHIVED,
      ]);
    });

    it('rejects PUBLISHED with 409', () => {
      expect(() => assertPublishable(DocumentStatus.PUBLISHED)).toThrow(
        ConflictException,
      );
      expect(() => assertPublishable(DocumentStatus.PUBLISHED)).toThrow(
        'Document is already published',
      );
    });
  });

  describe('assertArchivable', () => {
    it('allows PUBLISHED', () => {
      expect(() => assertArchivable(DocumentStatus.PUBLISHED)).not.toThrow();
      expect(ARCHIVABLE_STATUSES).toEqual([DocumentStatus.PUBLISHED]);
    });

    it('rejects ARCHIVED with 409', () => {
      expect(() => assertArchivable(DocumentStatus.ARCHIVED)).toThrow(
        ConflictException,
      );
      expect(() => assertArchivable(DocumentStatus.ARCHIVED)).toThrow(
        'Document is already archived',
      );
    });

    it('rejects DRAFT with 409 and specific message', () => {
      expect(() => assertArchivable(DocumentStatus.DRAFT)).toThrow(
        ConflictException,
      );
      expect(() => assertArchivable(DocumentStatus.DRAFT)).toThrow(
        'Only published documents can be archived',
      );
    });
  });
});
