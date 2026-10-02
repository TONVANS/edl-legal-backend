import { Module } from '@nestjs/common';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { DocumentTypesController } from './document-types.controller';
import { MobileCategoriesController } from './mobile-categories.controller';
import { MobileCategoriesService } from './mobile-categories.service';

@Module({
  controllers: [
    CategoriesController,
    DocumentTypesController,
    MobileCategoriesController,
  ],
  providers: [CategoriesService, MobileCategoriesService],
  exports: [CategoriesService],
})
export class CategoriesModule {}
