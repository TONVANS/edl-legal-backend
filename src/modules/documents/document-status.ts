import { ConflictException } from '@nestjs/common';
import { DocumentStatus } from '../../generated/prisma/client';

/** SUPERSEDED -> PUBLISHED restores an old version once no newer one is in force. */
export const PUBLISHABLE_STATUSES: readonly DocumentStatus[] = [
  DocumentStatus.DRAFT,
  DocumentStatus.SUPERSEDED,
] as const;

export function assertPublishable(status: DocumentStatus): void {
  if (status === DocumentStatus.PUBLISHED) {
    throw new ConflictException('Document is already published');
  }
}
