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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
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
  list(@Query() query: ListCategoriesQueryDto): Promise<CategoryListItem[]> {
    return this.categories.list(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number): Promise<CategoryWithTypes> {
    return this.categories.findOne(id);
  }

  @Post()
  create(
    @Body() dto: CreateCategoryDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentCategory> {
    return this.categories.create(dto, actorId, getRequestMeta(req));
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCategoryDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentCategory> {
    return this.categories.update(id, dto, actorId, getRequestMeta(req));
  }

  @Post(':id/types')
  createType(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateDocumentTypeDto,
    @CurrentUser('id') actorId: string,
    @Req() req: Request,
  ): Promise<DocumentType> {
    return this.categories.createType(id, dto, actorId, getRequestMeta(req));
  }
}
