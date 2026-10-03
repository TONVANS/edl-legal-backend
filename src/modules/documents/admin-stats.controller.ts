import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminJwtGuard } from '../../common/guards/admin-jwt.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminRole } from '../../generated/prisma/client';
import { AdminStats, AdminStatsService } from './admin-stats.service';

@ApiTags('admin-stats')
@ApiBearerAuth('admin')
@Controller('api/v1/admin/stats')
@UseGuards(AdminJwtGuard, RolesGuard)
@Roles(AdminRole.ADMIN, AdminRole.OFFICER)
export class AdminStatsController {
  constructor(private readonly stats: AdminStatsService) {}

  @Get()
  @ApiOperation({ summary: 'Dashboard statistics (non-deleted documents)' })
  @ApiOkResponse({
    description: 'Statistics summary of documents, views, and downloads',
  })
  getStats(): Promise<AdminStats> {
    return this.stats.getStats();
  }
}
