import { Module } from '@nestjs/common';
import { AdminStatsController } from './admin-stats.controller';
import { AdminStatsService } from './admin-stats.service';
import {
  DocumentPublishHook,
  NoopDocumentPublishHook,
} from './document-events';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  controllers: [DocumentsController, AdminStatsController],
  providers: [
    DocumentsService,
    AdminStatsService,
    // Task 12 replaces this provider with the FCM implementation.
    { provide: DocumentPublishHook, useClass: NoopDocumentPublishHook },
  ],
  exports: [DocumentsService, DocumentPublishHook],
})
export class DocumentsModule {}
