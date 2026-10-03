import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminJwtGuard } from '../../common/guards/admin-jwt.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { PaginatedResponse } from '../../common/utils/pagination';
import { getRequestMeta } from '../../common/utils/request-meta';
import { AdminRole } from '../../generated/prisma/client';
import { AdminUserView } from './admin-user.view';
import { AdminUsersService } from './admin-users.service';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';

@ApiTags('admin-users')
@ApiBearerAuth('admin')
@Controller('api/v1/admin/users')
@UseGuards(AdminJwtGuard, RolesGuard)
@Roles(AdminRole.ADMIN)
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOperation({ summary: 'List admin users with pagination and search' })
  @ApiOkResponse({ description: 'Paginated list of admin users' })
  list(
    @Query() query: ListAdminUsersQueryDto,
  ): Promise<PaginatedResponse<AdminUserView>> {
    return this.users.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get admin user profile by UUID' })
  @ApiOkResponse({ description: 'Admin user details' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<AdminUserView> {
    return this.users.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new admin user' })
  @ApiCreatedResponse({ description: 'Admin user created successfully' })
  create(
    @Body() dto: CreateAdminUserDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<AdminUserView> {
    return this.users.create(dto, actorId, getRequestMeta(req));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update admin user profile or role' })
  @ApiOkResponse({ description: 'Admin user updated successfully' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminUserDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<AdminUserView> {
    return this.users.update(id, dto, actorId, getRequestMeta(req));
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reset admin user password' })
  @ApiOkResponse({
    description: 'Password reset and sessions revoked successfully',
  })
  async resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    await this.users.resetPassword(
      id,
      dto.newPassword,
      actorId,
      getRequestMeta(req),
    );
    return { success: true };
  }
}
