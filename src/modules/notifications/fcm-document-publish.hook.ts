import { Injectable } from '@nestjs/common';
import { MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS } from '../../common/utils/mobile-visibility';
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
    // CONFIDENTIAL / SECRET are admin-only: never push their title or number
    // to the all-employees topic (TOR §2.1).
    if (
      !MOBILE_VISIBLE_CONFIDENTIALITY_LEVELS.includes(doc.confidentialityLevel)
    ) {
      return;
    }
    await this.notifications.sendNewLegalNotice(
      {
        id: doc.id,
        title: doc.title,
        docNumber: doc.documentNumber,
        publishedYear: doc.publishedYear,
        categoryName: doc.categoryName,
      },
      adminId,
      false,
    );
  }
}
