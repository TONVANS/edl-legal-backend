import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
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
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminJwtGuard } from '../../common/guards/admin-jwt.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { getRequestMeta } from '../../common/utils/request-meta';
import { AdminRole } from '../../generated/prisma/client';
import { QueryNotificationDto } from './dto/query-notification.dto';
import { SendNotificationDto } from './dto/send-notification.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth('admin')
@Controller('api/v1/notifications')
@UseGuards(AdminJwtGuard, RolesGuard)
@Roles(AdminRole.ADMIN, AdminRole.OFFICER)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary: 'List notification history with cursor pagination',
  })
  @ApiOkResponse({
    description: 'Cursor-paginated list of FCM notifications',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing or invalid admin JWT',
  })
  list(@Query() query: QueryNotificationDto) {
    return this.notifications.list(query);
  }

  @Post('send')
  @ApiOperation({
    summary: 'Manually re-broadcast a published legal notice to all employees',
  })
  @ApiOkResponse({
    description: 'Notification dispatched and logged successfully',
  })
  @ApiNotFoundResponse({
    description: 'Document not found or not published',
  })
  @ApiBadRequestResponse({
    description: 'Document is confidential or secret (push is forbidden)',
  })
  send(
    @Body() dto: SendNotificationDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ) {
    return this.notifications.manualSend(
      dto.documentId,
      actorId,
      getRequestMeta(req),
    );
  }
}
