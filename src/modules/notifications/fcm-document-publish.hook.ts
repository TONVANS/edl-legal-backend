import { Injectable } from '@nestjs/common';
import { MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS } from '../../common/utils/mobile-visibility';
import { DocumentStatus } from '../../generated/prisma/client';
import {
  DocumentPublishHook,
  PublishedDocumentInfo,
} from '../documents/document-events';
import { NotificationsService } from './notifications.service';

@Injectable()
export class FcmDocumentPublishHook extends DocumentPublishHook {
  constructor(private readonly notifications: NotificationsService) {
    super();
  }

  async onPublished(
    doc: PublishedDocumentInfo,
    adminId: string,
  ): Promise<void> {
    // Only a first publication is news. Restoring a superseded version is not
    // announced automatically (admins can send manually).
    if (doc.previousStatus !== DocumentStatus.DRAFT) {
      return;
    }
    // INTERNAL documents are admin-only: never push their title or number
    // to the all-employees topic.
    if (
      !MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS.includes(doc.confidentialityLevel)
    ) {
      return;
    }
    await this.notifications.announce(
      {
        id: doc.id,
        title: doc.title,
        documentNumber: doc.documentNumber,
        publishedYear: doc.publishedYear,
        categoryName: doc.categoryName,
        seriesId: doc.seriesId,
        versionNo: doc.versionNo,
      },
      adminId,
      false,
    );
  }
}
