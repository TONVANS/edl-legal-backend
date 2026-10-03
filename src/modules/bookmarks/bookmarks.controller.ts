import {
  Controller,
  Delete,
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
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EmployeeJwtGuard } from '../../common/guards/employee-jwt.guard';
import { PaginatedResponse } from '../../common/utils/pagination';
import { BookmarkedDocumentItem, BookmarksService } from './bookmarks.service';
import { ListBookmarksQueryDto } from './dto/list-bookmarks-query.dto';

@ApiTags('mobile')
@ApiBearerAuth('employee')
@Controller('api/v1/mobile/bookmarks')
@UseGuards(EmployeeJwtGuard)
export class BookmarksController {
  constructor(private readonly bookmarksService: BookmarksService) {}

  @Get()
  @ApiOperation({
    summary:
      'List legal documents bookmarked by the authenticated employee (only currently visible)',
  })
  @ApiOkResponse({
    description: 'Paginated list of bookmarked documents',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  list(
    @Query() query: ListBookmarksQueryDto,
    @CurrentUser('id') employeeId: string,
  ): Promise<PaginatedResponse<BookmarkedDocumentItem>> {
    return this.bookmarksService.listBookmarks(employeeId, query);
  }

  @Post(':documentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Save document to employee quick-access bookmarks (idempotent)',
  })
  @ApiOkResponse({
    description: 'Document bookmarked successfully',
  })
  @ApiNotFoundResponse({
    description: 'Document not found, not published, archived, or confidential',
  })
  add(
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser('id') employeeId: string,
  ): Promise<{ success: true }> {
    return this.bookmarksService.addBookmark(employeeId, documentId);
  }

  @Delete(':documentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Remove document from employee bookmarks (idempotent)',
  })
  @ApiOkResponse({
    description: 'Document removed from bookmarks successfully',
  })
  remove(
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @CurrentUser('id') employeeId: string,
  ): Promise<{ success: true }> {
    return this.bookmarksService.removeBookmark(employeeId, documentId);
  }
}
