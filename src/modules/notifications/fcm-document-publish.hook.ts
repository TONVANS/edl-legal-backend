import { Injectable } from '@nestjs/common';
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
