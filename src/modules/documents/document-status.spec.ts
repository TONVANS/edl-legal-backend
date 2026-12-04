import { ConflictException } from '@nestjs/common';
import { DocumentStatus } from '../../generated/prisma/client';
import { assertPublishable, PUBLISHABLE_STATUSES } from './document-status';

describe('document-status', () => {
  describe('assertPublishable', () => {
    it('allows DRAFT and SUPERSEDED (restore)', () => {
      expect(() => assertPublishable(DocumentStatus.DRAFT)).not.toThrow();
      expect(() => assertPublishable(DocumentStatus.SUPERSEDED)).not.toThrow();
      expect(PUBLISHABLE_STATUSES).toEqual([
        DocumentStatus.DRAFT,
        DocumentStatus.SUPERSEDED,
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
});
