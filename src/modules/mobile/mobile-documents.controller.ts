import {
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EmployeeJwtGuard } from '../../common/guards/employee-jwt.guard';
import { PaginatedResponse } from '../../common/utils/pagination';
import { getRequestMeta } from '../../common/utils/request-meta';
import { SearchMobileDocumentsDto } from './dto/search-mobile-documents.dto';
import {
  MobileDocumentDetail,
  MobileDocumentListItem,
  MobileDocumentsService,
  MobileDocumentVersion,
} from './mobile-documents.service';

@ApiTags('mobile')
@ApiBearerAuth('employee')
@Controller('api/v1/mobile/documents')
@UseGuards(EmployeeJwtGuard)
export class MobileDocumentsController {
  constructor(private readonly mobileDocuments: MobileDocumentsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Search and list published documents for mobile employees with bookmark status',
  })
  @ApiOkResponse({
    description: 'Paginated list of visible documents',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  search(
    @Query() query: SearchMobileDocumentsDto,
    @CurrentUser('id') employeeId: string,
  ): Promise<PaginatedResponse<MobileDocumentListItem>> {
    return this.mobileDocuments.searchPublishedDocuments(query, employeeId);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Get document detail with bookmark status (increments viewCount and audits VIEW)',
  })
  @ApiOkResponse({
    description: 'Document details',
  })
  @ApiNotFoundResponse({
    description: 'Document not found, not published, or internal',
  })
  getDetail(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') employeeId: string,
    @Req() req: Request,
  ): Promise<MobileDocumentDetail> {
    return this.mobileDocuments.getDocumentDetail(
      id,
      employeeId,
      getRequestMeta(req),
    );
  }

  @Get(':id/versions')
  @ApiOperation({
    summary:
      'List the versions of this document an employee may open, newest first (not audited)',
  })
  @ApiOkResponse({
    description:
      'Versions in force (PUBLISHED / ມີຜົນບັງຄັບໃຊ້) or replaced (SUPERSEDED / ຖືກລົບລ້າງ)',
  })
  @ApiNotFoundResponse({
    description: 'Document not found or not visible to employees',
  })
  listVersions(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MobileDocumentVersion[]> {
    return this.mobileDocuments.listVersions(id);
  }

  @Get(':id/stream')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary:
      'Byte-range PDF streaming (206 Partial Content) for mobile inline viewer',
  })
  @ApiNotFoundResponse({
    description: 'Document unavailable or file not found',
  })
  async stream(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('range') range: string | undefined,
    @CurrentUser('id') employeeId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.mobileDocuments.streamPdf(
      id,
      employeeId,
      range,
      res,
      getRequestMeta(req),
    );
  }

  @Get(':id/download')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary:
      'Binary PDF download for mobile offline caching (increments downloadCount and audits DOWNLOAD)',
  })
  @ApiNotFoundResponse({
    description: 'Document unavailable or file not found',
  })
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') employeeId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.mobileDocuments.downloadPdf(
      id,
      employeeId,
      res,
      getRequestMeta(req),
    );
  }
}
