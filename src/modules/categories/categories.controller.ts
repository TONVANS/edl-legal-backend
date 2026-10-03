import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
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
import {
  AdminRole,
  DocumentCategory,
  DocumentType,
} from '../../generated/prisma/client';
import {
  CategoriesService,
  CategoryListItem,
  CategoryWithTypes,
} from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateDocumentTypeDto } from './dto/create-document-type.dto';
import { ListCategoriesQueryDto } from './dto/list-categories-query.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@ApiTags('categories')
@ApiBearerAuth('admin')
@Controller('api/v1/categories')
@UseGuards(AdminJwtGuard, RolesGuard)
@Roles(AdminRole.ADMIN, AdminRole.OFFICER)
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'List document categories with document counts' })
  @ApiOkResponse({ description: 'List of categories' })
  list(@Query() query: ListCategoriesQueryDto): Promise<CategoryListItem[]> {
    return this.categories.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get category detail including sub-document-types' })
  @ApiOkResponse({ description: 'Category details with sub-types' })
  @ApiNotFoundResponse({ description: 'Category not found' })
  findOne(@Param('id', ParseIntPipe) id: number): Promise<CategoryWithTypes> {
    return this.categories.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new document category' })
  @ApiCreatedResponse({ description: 'Category created successfully' })
  create(
    @Body() dto: CreateCategoryDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentCategory> {
    return this.categories.create(dto, actorId, getRequestMeta(req));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a document category' })
  @ApiOkResponse({ description: 'Category updated successfully' })
  @ApiNotFoundResponse({ description: 'Category not found' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCategoryDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentCategory> {
    return this.categories.update(id, dto, actorId, getRequestMeta(req));
  }

  @Post(':id/types')
  @ApiOperation({
    summary: 'Create a new document sub-type under this category',
  })
  @ApiCreatedResponse({ description: 'Document type created successfully' })
  @ApiNotFoundResponse({ description: 'Parent category not found' })
  createType(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateDocumentTypeDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentType> {
    return this.categories.createType(id, dto, actorId, getRequestMeta(req));
  }
}
