import { Module } from '@nestjs/common';
import { FcmDocumentPublishHook } from '../notifications/fcm-document-publish.hook';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminStatsController } from './admin-stats.controller';
import { AdminStatsService } from './admin-stats.service';
import { DocumentPublishHook } from './document-events';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [NotificationsModule],
  controllers: [DocumentsController, AdminStatsController],
  providers: [
    DocumentsService,
    AdminStatsService,
    { provide: DocumentPublishHook, useClass: FcmDocumentPublishHook },
  ],
  exports: [DocumentsService, DocumentPublishHook],
})
export class DocumentsModule {}
