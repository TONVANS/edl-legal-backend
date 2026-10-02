import { Injectable, Logger } from '@nestjs/common';
import {
  getMessaging,
  Message,
  MessagingTopicManagementResponse,
} from 'firebase-admin/messaging';
import { initFirebaseAdmin } from '../../config/firebase.config';

@Injectable()
export class FcmMessagingService {
  private readonly logger = new Logger(FcmMessagingService.name);

  constructor() {
    initFirebaseAdmin();
  }

  async send(message: Message, dryRun?: boolean): Promise<string> {
    return getMessaging().send(message, dryRun);
  }

  async subscribeToTopic(
    tokens: string | string[],
    topic: string,
  ): Promise<MessagingTopicManagementResponse> {
    return getMessaging().subscribeToTopic(tokens, topic);
  }

  async unsubscribeFromTopic(
    tokens: string | string[],
    topic: string,
  ): Promise<MessagingTopicManagementResponse> {
    return getMessaging().unsubscribeFromTopic(tokens, topic);
  }
}
