import { Logger, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import type { Readable } from 'stream';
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
 * Resolves once the source has its first data (or has ended) without having
 * written anything to the client; rejects when the source errors first.
 * Storage streams may open lazily (fs `createReadStream`) or fail on first
 * read (S3 body), so this is the point where "object missing" is detected.
 * Also resolves when the client disconnects, so nothing waits forever.
 */
function waitForFirstData(source: Readable, res: Response): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      source.removeListener('readable', onReadable);
      source.removeListener('error', onError);
      res.removeListener('close', onClose);
    };
    const onReadable = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    source.once('readable', onReadable);
    source.once('error', onError);
    res.once('close', onClose);
  });
}

/**
 * Streams a stored PDF with `Range` support (TOR §6.5.4). The storage stream
 * is opened and its first data awaited BEFORE any header is written, so a
 * missing or unreadable object surfaces as an exception (a normal JSON
 * 404/500 through the exception filter) and the function never reports
 * success for it. After the headers are out, a failure destroys the response
 * (the client sees a truncated body) instead of throwing.
 */
export async function sendPdfStream(
  res: Response,
  options: SendPdfStreamOptions,
): Promise<SendPdfStreamResult> {
  const { storage, key, fileSize, rangeHeader, disposition, fileName } =
    options;

  // An empty / whitespace Range header means "no range" (TOR §6.5.4).
  const rangeText = rangeHeader?.trim() ? rangeHeader : undefined;
  const range =
    rangeText === undefined ? undefined : parseRange(rangeText, fileSize);
  if (rangeText !== undefined && range === null) {
    res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
    res.end();
    return { status: 416 };
  }

  const stream = await storage.getObjectStream(key, range ?? undefined);
  // Keeps a late source error (after the first data, before pipeline takes
  // over below) from becoming an unhandled 'error' event.
  const errorGuard = () => undefined;
  stream.on('error', errorGuard);
  try {
    await waitForFirstData(stream, res);
  } catch (error) {
    stream.destroy();
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new NotFoundException('File not found in storage');
    }
    throw error;
  }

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
    const piping = pipeline(stream, res);
    stream.removeListener('error', errorGuard);
    await piping;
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
