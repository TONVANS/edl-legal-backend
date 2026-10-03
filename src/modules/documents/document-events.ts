import { Injectable } from '@nestjs/common';
import type { ConfidentialityLevel } from '../../generated/prisma/client';

export interface PublishedDocumentInfo {
  id: string;
  documentNumber: string;
  title: string;
  publishedYear: number;
  categoryName: string;
  confidentialityLevel: ConfidentialityLevel;
}

/**
 * Hook invoked after a document is published (DRAFT | ARCHIVED -> PUBLISHED).
 * Task 12 replaces the default no-op provider with the FCM implementation.
 */
export abstract class DocumentPublishHook {
  abstract onPublished(
    doc: PublishedDocumentInfo,
    adminId: string,
  ): Promise<void>;
}

@Injectable()
export class NoopDocumentPublishHook extends DocumentPublishHook {
  async onPublished(): Promise<void> {}
}
