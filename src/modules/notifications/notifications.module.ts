import { Module } from '@nestjs/common';
import { FcmDocumentPublishHook } from './fcm-document-publish.hook';
import { FcmMessagingService } from './fcm-messaging.service';
import { MobileNotificationsController } from './mobile-notifications.controller';
import { MobileNotificationsService } from './mobile-notifications.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  controllers: [NotificationsController, MobileNotificationsController],
  providers: [
    NotificationsService,
    MobileNotificationsService,
    FcmMessagingService,
    FcmDocumentPublishHook,
  ],
  exports: [
    NotificationsService,
    MobileNotificationsService,
    FcmMessagingService,
    FcmDocumentPublishHook,
  ],
})
export class NotificationsModule {}
