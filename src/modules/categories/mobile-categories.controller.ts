import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { EmployeeJwtGuard } from '../../common/guards/employee-jwt.guard';
import {
  MobileCategoriesService,
  MobileCategoryView,
} from './mobile-categories.service';

@ApiTags('mobile')
@ApiBearerAuth('employee')
@Controller('api/v1/mobile/categories')
@UseGuards(EmployeeJwtGuard)
export class MobileCategoriesController {
  constructor(private readonly categories: MobileCategoriesService) {}

  @Get()
  @ApiOperation({
    summary: 'List document categories and published document count for mobile',
  })
  @ApiOkResponse({
    description: 'List of categories with published document count',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired employee JWT',
  })
  list(): Promise<MobileCategoryView[]> {
    return this.categories.list();
  }
}
