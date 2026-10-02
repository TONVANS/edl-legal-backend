import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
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
  list(): Promise<MobileCategoryView[]> {
    return this.categories.list();
  }
}
