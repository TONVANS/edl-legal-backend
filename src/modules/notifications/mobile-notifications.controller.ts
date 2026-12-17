import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EmployeeJwtGuard } from '../../common/guards/employee-jwt.guard';
import { ListMobileNotificationsDto } from './dto/list-mobile-notifications.dto';
import {
  MarkAllNotificationsReadResponse,
  MarkDocumentNotificationsReadResponse,
  MarkNotificationReadResponse,
  MobileNotificationsListResponse,
  MobileNotificationsService,
  MobileUnreadCountResponse,
} from './mobile-notifications.service';

@ApiTags('mobile')
@ApiBearerAuth('employee')
@Controller('api/v1/mobile/notifications')
@UseGuards(EmployeeJwtGuard)
export class MobileNotificationsController {
  constructor(
    private readonly mobileNotifications: MobileNotificationsService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'List notifications for mobile employee with read/unread state and unreadCount',
  })
  @ApiOkResponse({
    description: 'Paginated list of notifications with meta.unreadCount',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  list(
    @Query() query: ListMobileNotificationsDto,
    @CurrentUser('id') employeeId: string,
  ): Promise<MobileNotificationsListResponse> {
    return this.mobileNotifications.list(employeeId, query);
  }

  @Get('unread-count')
  @ApiOperation({
    summary: 'Get unread notification count for mobile bell badge',
  })
  @ApiOkResponse({
    description: 'Current unread notification count',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  getUnreadCount(
    @CurrentUser('id') employeeId: string,
  ): Promise<MobileUnreadCountResponse> {
    return this.mobileNotifications.getUnreadCount(employeeId);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark all visible notifications as read (idempotent)',
  })
  @ApiOkResponse({
    description: 'All current notifications marked as read',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  markAllAsRead(
    @CurrentUser('id') employeeId: string,
  ): Promise<MarkAllNotificationsReadResponse> {
    return this.mobileNotifications.markAllAsRead(employeeId);
  }

  @Post('documents/:documentId/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mark unread notifications for a document as read (idempotent; useful after FCM push tap)',
  })
  @ApiOkResponse({
    description: 'Unread notifications for the document marked as read',
  })
  @ApiBadRequestResponse({
    description: 'Invalid documentId UUID',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  markDocumentAsRead(
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser('id') employeeId: string,
  ): Promise<MarkDocumentNotificationsReadResponse> {
    return this.mobileNotifications.markDocumentNotificationsAsRead(
      employeeId,
      documentId,
    );
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a single notification as read (idempotent)',
  })
  @ApiOkResponse({
    description: 'Notification marked as read',
  })
  @ApiBadRequestResponse({
    description: 'Notification ID is not a positive numeric string',
  })
  @ApiNotFoundResponse({
    description: 'Notification not found or document is no longer visible',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  markAsRead(
    @Param('id') id: string,
    @CurrentUser('id') employeeId: string,
  ): Promise<MarkNotificationReadResponse> {
    return this.mobileNotifications.markAsRead(employeeId, id);
  }
}
