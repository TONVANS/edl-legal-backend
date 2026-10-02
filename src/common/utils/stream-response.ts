import { Logger } from '@nestjs/common';
import type { Response } from 'express';
import { pipeline } from 'stream/promises';
import type { StorageService } from '../../modules/storage/storage.service';
import { parseRange } from './range';

const logger = new Logger('PdfStream');

export interface SendPdfStreamOptions {
  storage: StorageService;
  key: string;
  fileSize: number;
  /** Raw `Range` request header, if any. */
  rangeHeader?: string;
  disposition: 'inline' | 'attachment';
  fileName: string;
}

export interface SendPdfStreamResult {
  status: 200 | 206 | 416;
  /** First byte served (0 for a full response); absent for 416. */
  start?: number;
}

/**
 * Streams a stored PDF with `Range` support (TOR §6.5.4). The storage stream
 * is opened BEFORE any header is written, so a missing object surfaces as an
 * exception (a normal JSON 404 through the exception filter). After the
 * headers are out, a failure destroys the response (the client sees a
 * truncated body) instead of throwing.
 */
export async function sendPdfStream(
  res: Response,
  options: SendPdfStreamOptions,
): Promise<SendPdfStreamResult> {
  const { storage, key, fileSize, rangeHeader, disposition, fileName } =
    options;

  const range =
    rangeHeader === undefined ? undefined : parseRange(rangeHeader, fileSize);
  if (rangeHeader !== undefined && range === null) {
    res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
    res.end();
    return { status: 416 };
  }

  const stream = await storage.getObjectStream(key, range ?? undefined);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  if (range) {
    res.status(206);
    res.setHeader(
      'Content-Range',
      `bytes ${range.start}-${range.end}/${fileSize}`,
    );
    res.setHeader('Content-Length', range.end - range.start + 1);
  } else {
    res.status(200);
    res.setHeader('Content-Length', fileSize);
  }

  try {
    // pipeline destroys the source when the client goes away and the
    // destination when the source fails, so no file descriptor leaks.
    await pipeline(stream, res);
  } catch (error) {
    if (!res.destroyed) res.destroy();
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      logger.warn(
        `Stream of ${key} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return range
    ? { status: 206, start: range.start }
    : { status: 200, start: 0 };
}
