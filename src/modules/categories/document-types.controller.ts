import {
  Body,
  Controller,
  Delete,
  Param,
  ParseIntPipe,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminJwtGuard } from '../../common/guards/admin-jwt.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { getRequestMeta } from '../../common/utils/request-meta';
import { AdminRole, DocumentType } from '../../generated/prisma/client';
import { CategoriesService } from './categories.service';
import { UpdateDocumentTypeDto } from './dto/update-document-type.dto';

@ApiTags('categories')
@ApiBearerAuth('admin')
@Controller('api/v1/document-types')
@UseGuards(AdminJwtGuard, RolesGuard)
@Roles(AdminRole.ADMIN, AdminRole.OFFICER)
export class DocumentTypesController {
  constructor(private readonly categories: CategoriesService) {}

  @Patch(':id')
  @ApiOperation({ summary: 'Update a document sub-type' })
  @ApiOkResponse({ description: 'Document type updated successfully' })
  @ApiNotFoundResponse({ description: 'Document type not found' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDocumentTypeDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentType> {
    return this.categories.updateType(id, dto, actorId, getRequestMeta(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a document sub-type' })
  @ApiOkResponse({ description: 'Document type deleted successfully' })
  @ApiNotFoundResponse({ description: 'Document type not found' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    await this.categories.deleteType(id, actorId, getRequestMeta(req));
    return { success: true };
  }
}
