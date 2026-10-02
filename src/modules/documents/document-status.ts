import { ConflictException } from '@nestjs/common';
import { DocumentStatus } from '../../generated/prisma/client';

export const PUBLISHABLE_STATUSES: readonly DocumentStatus[] = [
  DocumentStatus.DRAFT,
  DocumentStatus.ARCHIVED,
] as const;

export const ARCHIVABLE_STATUSES: readonly DocumentStatus[] = [
  DocumentStatus.PUBLISHED,
] as const;

export function assertPublishable(status: DocumentStatus): void {
  if (status === DocumentStatus.PUBLISHED) {
    throw new ConflictException('Document is already published');
  }
}

export function assertArchivable(status: DocumentStatus): void {
  if (status === DocumentStatus.ARCHIVED) {
    throw new ConflictException('Document is already archived');
  }
  if (status === DocumentStatus.DRAFT) {
    throw new ConflictException('Only published documents can be archived');
  }
}
