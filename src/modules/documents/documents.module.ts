import { Module } from '@nestjs/common';
import { AdminStatsController } from './admin-stats.controller';
import { AdminStatsService } from './admin-stats.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  controllers: [DocumentsController, AdminStatsController],
  providers: [DocumentsService, AdminStatsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
