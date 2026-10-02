import { Module } from '@nestjs/common';
import { FcmDocumentPublishHook } from './fcm-document-publish.hook';
import { FcmMessagingService } from './fcm-messaging.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    FcmMessagingService,
    FcmDocumentPublishHook,
  ],
  exports: [NotificationsService, FcmMessagingService, FcmDocumentPublishHook],
})
export class NotificationsModule {}
