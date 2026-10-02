import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Observable } from 'rxjs';
import { MAX_PDF_SIZE } from '../../common/utils/file-helper';

export const FILE_TOO_LARGE_MESSAGE = 'File exceeds 50 MB limit';

const MulterFileInterceptor = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_PDF_SIZE,
    files: 1,
    fields: 20,
    parts: 21,
    fieldSize: 1024 * 1024,
  },
});

/**
 * Single `file` part held in memory (max 50 MB). Multer errors become clean
 * client errors: size limit -> 413 with a fixed message, everything else
 * (unexpected field, too many files, malformed multipart) -> 400, never 500.
 */
@Injectable()
export class PdfUploadInterceptor
  extends MulterFileInterceptor
  implements NestInterceptor
{
  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    try {
      return await super.intercept(context, next);
    } catch (error) {
      if (error instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException(FILE_TOO_LARGE_MESSAGE);
      }
      if (error instanceof HttpException) throw error;
      if ((error as { name?: string })?.name === 'MulterError') {
        throw new BadRequestException((error as Error).message);
      }
      throw error;
    }
  }
}
