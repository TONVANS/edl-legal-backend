import { Injectable } from '@nestjs/common';
import type {
  ConfidentialityLevel,
  DocumentStatus,
} from '../../generated/prisma/client';

export interface PublishedDocumentInfo {
  id: string;
  documentNumber: string;
  title: string;
  publishedYear: number;
  categoryName: string;
  confidentialityLevel: ConfidentialityLevel;
  seriesId: string;
  /** 1 for a new document, > 1 for a revision. */
  versionNo: number;
  /** Status before publishing: DRAFT is a first publication, anything else a re-publication. */
  previousStatus: DocumentStatus;
}

/**
 * Hook invoked after a document is published (DRAFT | SUPERSEDED -> PUBLISHED).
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
