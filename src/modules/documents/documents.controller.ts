import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminJwtGuard } from '../../common/guards/admin-jwt.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { PaginatedResponse } from '../../common/utils/pagination';
import { getRequestMeta } from '../../common/utils/request-meta';
import { AdminRole } from '../../generated/prisma/client';
import {
  CreateDocumentDto,
  CreateDocumentFormDto,
} from './dto/create-document.dto';
import { QueryDocumentDto } from './dto/query-document.dto';
import {
  UpdateDocumentDto,
  UpdateDocumentFormDto,
} from './dto/update-document.dto';
import {
  DocumentDetail,
  DocumentListItem,
  DocumentsService,
} from './documents.service';
import { PdfUploadInterceptor } from './pdf-upload.interceptor';

@ApiTags('documents')
@ApiBearerAuth('admin')
@Controller('api/v1/documents')
@UseGuards(AdminJwtGuard, RolesGuard)
@Roles(AdminRole.ADMIN, AdminRole.OFFICER)
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post()
  @UseInterceptors(PdfUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateDocumentFormDto })
  @ApiOperation({ summary: 'Upload a PDF and create a DRAFT document' })
  create(
    @Body() dto: CreateDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentDetail> {
    return this.documents.create(dto, file, actorId, getRequestMeta(req));
  }

  @Get()
  @ApiOperation({ summary: 'List and search non-deleted documents' })
  list(
    @Query() query: QueryDocumentDto,
  ): Promise<PaginatedResponse<DocumentListItem>> {
    return this.documents.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<DocumentDetail> {
    return this.documents.findOne(id);
  }

  @Patch(':id')
  @UseInterceptors(PdfUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UpdateDocumentFormDto })
  @ApiOperation({
    summary: 'Update metadata and/or replace the PDF',
    description:
      'Status is not changeable here. To clear expiryDate, summary or typeId send an empty string (multipart) or null (JSON body).',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentDetail> {
    return this.documents.update(id, dto, file, actorId, getRequestMeta(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft-delete a document (the file is retained)' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    await this.documents.remove(id, actorId, getRequestMeta(req));
    return { success: true };
  }

  @Get(':id/stream')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Inline PDF preview (supports Range) for any non-deleted document',
  })
  async stream(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('range') range: string | undefined,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.documents.streamPreview(
      id,
      res,
      range,
      actorId,
      getRequestMeta(req),
    );
  }
}
