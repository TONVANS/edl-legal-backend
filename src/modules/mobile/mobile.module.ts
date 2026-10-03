import { Module } from '@nestjs/common';
import { MobileDocumentsController } from './mobile-documents.controller';
import { MobileDocumentsService } from './mobile-documents.service';

@Module({
  controllers: [MobileDocumentsController],
  providers: [MobileDocumentsService],
  exports: [MobileDocumentsService],
})
export class MobileModule {}
