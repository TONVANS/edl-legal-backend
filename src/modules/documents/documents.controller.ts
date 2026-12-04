import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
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
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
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
import {
  CreateRevisionDto,
  CreateRevisionFormDto,
} from './dto/create-revision.dto';
import { QueryDocumentDto } from './dto/query-document.dto';
import {
  UpdateDocumentDto,
  UpdateDocumentFormDto,
} from './dto/update-document.dto';
import {
  DocumentDetail,
  DocumentListItem,
  DocumentsService,
  DocumentVersionItem,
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
  @ApiCreatedResponse({ description: 'Draft document created successfully' })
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
  @ApiOkResponse({ description: 'Paginated list of documents' })
  list(
    @Query() query: QueryDocumentDto,
  ): Promise<PaginatedResponse<DocumentListItem>> {
    return this.documents.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get document details by UUID' })
  @ApiOkResponse({ description: 'Document details' })
  @ApiNotFoundResponse({ description: 'Document not found' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<DocumentDetail> {
    return this.documents.findOne(id);
  }

  @Post(':id/revisions')
  @UseInterceptors(PdfUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateRevisionFormDto })
  @ApiOperation({
    summary: 'Create the next version of a published document (as a DRAFT)',
    description:
      'Needs a new documentNumber, effectiveDate and PDF; other fields default to the source version (expiryDate defaults to none). Publishing the revision marks the source SUPERSEDED (ຖືກລົບລ້າງ).',
  })
  @ApiCreatedResponse({ description: 'Draft revision created' })
  @ApiConflictResponse({
    description:
      'Source is not the version in force, a draft revision already exists, or the document number is taken',
  })
  @ApiNotFoundResponse({ description: 'Document not found' })
  createRevision(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRevisionDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentDetail> {
    return this.documents.createRevision(
      id,
      dto,
      file,
      actorId,
      getRequestMeta(req),
    );
  }

  @Get(':id/versions')
  @ApiOperation({
    summary: 'List every version of the document, newest first',
  })
  @ApiOkResponse({ description: 'Versions of the document series' })
  @ApiNotFoundResponse({ description: 'Document not found' })
  listVersions(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DocumentVersionItem[]> {
    return this.documents.listVersions(id);
  }

  @Patch(':id')
  @UseInterceptors(PdfUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UpdateDocumentFormDto })
  @ApiOperation({
    summary: 'Update metadata and/or replace the PDF of a draft',
    description:
      'Status is not changeable here. The PDF can only be replaced while the document is a DRAFT; a published document needs a revision. To clear expiryDate, summary, changeSummary or typeId send an empty string (multipart) or null (JSON body).',
  })
  @ApiOkResponse({ description: 'Document updated successfully' })
  @ApiConflictResponse({
    description:
      'PDF replacement on a non-draft document, or document number taken',
  })
  @ApiNotFoundResponse({ description: 'Document not found' })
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
  @ApiOperation({ summary: 'Soft-delete a document and delete its stored PDF' })
  @ApiOkResponse({ description: 'Document soft-deleted successfully' })
  @ApiNotFoundResponse({ description: 'Document not found' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    await this.documents.remove(id, actorId, getRequestMeta(req));
    return { success: true };
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Publish a draft or superseded document',
    description:
      'Older published versions of the same document become SUPERSEDED. Refused while a newer version is in force.',
  })
  @ApiOkResponse({ description: 'The document is now published (in force)' })
  @ApiConflictResponse({
    description:
      'Document is already published, or a newer version is in force',
  })
  @ApiNotFoundResponse({ description: 'Document not found' })
  publish(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentDetail> {
    return this.documents.publish(id, actorId, getRequestMeta(req));
  }

  @Get(':id/stream')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Inline PDF preview (supports Range) for any non-deleted document',
  })
  @ApiOkResponse({
    description:
      'PDF stream (returns 200 OK or 206 Partial Content for byte-range requests)',
  })
  @ApiNotFoundResponse({ description: 'Document or PDF file not found' })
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
