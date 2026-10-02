import { Logger, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { EventEmitter } from 'events';
import { Readable, Writable } from 'stream';
import type { StorageService } from '../../modules/storage/storage.service';
import { sendPdfStream } from './stream-response';

class FakeResponse extends Writable {
  statusCode = 0;
  headers: Record<string, string | number> = {};
  headersSent = false;
  body: Buffer[] = [];

  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string | number): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }
  writeHead(code: number, headers?: Record<string, string | number>): this {
    this.statusCode = code;
    for (const [k, v] of Object.entries(headers ?? {})) this.setHeader(k, v);
    this.headersSent = true;
    return this;
  }
  _write(
    chunk: Buffer,
    _enc: BufferEncoding,
    cb: (error?: Error | null) => void,
  ): void {
    this.headersSent = true;
    this.body.push(chunk);
    cb();
  }
}

const content = Buffer.from('%PDF-1.7\n0123456789');
const asRes = (res: FakeResponse) => res as unknown as Response;

function storageOf(getObjectStream: jest.Mock): StorageService {
  return { getObjectStream } as unknown as StorageService;
}

const base = {
  key: 'documents/2026/00000000-0000-4000-8000-000000000000.pdf',
  fileSize: content.length,
  disposition: 'inline' as const,
  fileName: 'ຂໍ້ຕົກລົງ.pdf',
};

const finished = (res: FakeResponse) =>
  new Promise<void>((resolve) => {
    if (res.writableFinished || res.destroyed) return resolve();
    (res as EventEmitter).once('close', () => resolve());
  });

describe('sendPdfStream', () => {
  it('sends 200 with full headers when there is no Range', async () => {
    const get: jest.Mock = jest
      .fn()
      .mockResolvedValue(Readable.from([content]));
    const res = new FakeResponse();

    const result = await sendPdfStream(asRes(res), {
      ...base,
      storage: storageOf(get),
    });
    await finished(res);

    expect(result).toEqual({ status: 200, start: 0 });
    expect(get).toHaveBeenCalledWith(base.key, undefined);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': 'application/pdf',
      'accept-ranges': 'bytes',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-length': content.length,
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(base.fileName)}`,
    });
    expect(res.headers).not.toHaveProperty('content-range');
    expect(Buffer.concat(res.body)).toEqual(content);
  });

  it('sends 206 with Content-Range and Content-Length for a range', async () => {
    const get: jest.Mock = jest
      .fn()
      .mockResolvedValue(Readable.from([content.subarray(0, 10)]));
    const res = new FakeResponse();

    const result = await sendPdfStream(asRes(res), {
      ...base,
      disposition: 'attachment',
      rangeHeader: 'bytes=0-9',
      storage: storageOf(get),
    });
    await finished(res);

    expect(result).toEqual({ status: 206, start: 0 });
    expect(get).toHaveBeenCalledWith(base.key, { start: 0, end: 9 });
    expect(res.statusCode).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 0-9/${content.length}`);
    expect(res.headers['content-length']).toBe(10);
    expect(String(res.headers['content-disposition'])).toMatch(/^attachment;/);
  });

  it('reports the start offset of an open-ended range', async () => {
    const get: jest.Mock = jest
      .fn()
      .mockResolvedValue(Readable.from([content]));
    const res = new FakeResponse();
    const result = await sendPdfStream(asRes(res), {
      ...base,
      rangeHeader: 'bytes=5-',
      storage: storageOf(get),
    });
    await finished(res);
    expect(result).toEqual({ status: 206, start: 5 });
    expect(res.headers['content-range']).toBe(
      `bytes 5-${content.length - 1}/${content.length}`,
    );
  });

  it('answers 416 with Content-Range */size for an unsatisfiable range', async () => {
    const get: jest.Mock = jest.fn();
    const res = new FakeResponse();
    const endSpy = jest.spyOn(res, 'end');

    const result = await sendPdfStream(asRes(res), {
      ...base,
      rangeHeader: 'bytes=999-',
      storage: storageOf(get),
    });

    expect(result).toEqual({ status: 416 });
    expect(res.statusCode).toBe(416);
    expect(res.headers['content-range']).toBe(`bytes */${content.length}`);
    expect(endSpy).toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('throws NotFound before any header is written', async () => {
    const get: jest.Mock = jest.fn().mockRejectedValue(new NotFoundException());
    const res = new FakeResponse();

    await expect(
      sendPdfStream(asRes(res), { ...base, storage: storageOf(get) }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(res.headers).toEqual({});
    expect(res.statusCode).toBe(0);
    expect(res.headersSent).toBe(false);
  });

  it.each(['', '   '])(
    'treats an empty Range header (%j) as no range',
    async (rangeHeader) => {
      const get: jest.Mock = jest
        .fn()
        .mockResolvedValue(Readable.from([content]));
      const res = new FakeResponse();

      const result = await sendPdfStream(asRes(res), {
        ...base,
        rangeHeader,
        storage: storageOf(get),
      });
      await finished(res);

      expect(result).toEqual({ status: 200, start: 0 });
      expect(get).toHaveBeenCalledWith(base.key, undefined);
      expect(res.statusCode).toBe(200);
      expect(Buffer.concat(res.body)).toEqual(content);
    },
  );

  it('maps an ENOENT raised when the lazy stream opens to NotFound, writing nothing', async () => {
    const source = new Readable({
      read() {
        const error: NodeJS.ErrnoException = new Error('no such file');
        error.code = 'ENOENT';
        this.destroy(error);
      },
    });
    const get: jest.Mock = jest.fn().mockResolvedValue(source);
    const res = new FakeResponse();
    const endSpy = jest.spyOn(res, 'end');

    const attempt = sendPdfStream(asRes(res), {
      ...base,
      storage: storageOf(get),
    });

    await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
    await expect(attempt).rejects.toThrow('File not found in storage');
    expect(source.destroyed).toBe(true);
    expect(res.headers).toEqual({});
    expect(res.statusCode).toBe(0);
    expect(res.headersSent).toBe(false);
    expect(res.destroyed).toBe(false);
    expect(endSpy).not.toHaveBeenCalled();
  });

  it('rethrows any other error raised before the first byte, leaving the response intact', async () => {
    const failure = new Error('EIO: i/o error');
    const source = new Readable({
      read() {
        this.destroy(failure);
      },
    });
    const get: jest.Mock = jest.fn().mockResolvedValue(source);
    const res = new FakeResponse();

    await expect(
      sendPdfStream(asRes(res), { ...base, storage: storageOf(get) }),
    ).rejects.toBe(failure);
    expect(source.destroyed).toBe(true);
    expect(res.headers).toEqual({});
    expect(res.headersSent).toBe(false);
    expect(res.destroyed).toBe(false);
  });

  it('serves an empty stream without hanging', async () => {
    const get: jest.Mock = jest.fn().mockResolvedValue(Readable.from([]));
    const res = new FakeResponse();

    const result = await sendPdfStream(asRes(res), {
      ...base,
      storage: storageOf(get),
    });
    await finished(res);

    expect(result).toMatchObject({ status: 200 });
  });

  it('destroys the response without throwing when the stream fails mid-flight', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    let reads = 0;
    const source = new Readable({
      read() {
        reads += 1;
        if (reads === 1) {
          this.push(content.subarray(0, 4));
        } else {
          // Fail only after the first chunk has reached the client.
          setTimeout(() => this.destroy(new Error('disk gone')), 10);
        }
      },
    });
    const get: jest.Mock = jest.fn().mockResolvedValue(source);
    const res = new FakeResponse();

    await expect(
      sendPdfStream(asRes(res), { ...base, storage: storageOf(get) }),
    ).resolves.toMatchObject({ status: 200 });
    await finished(res);
    expect(res.headersSent).toBe(true);
    expect(res.destroyed).toBe(true);
    expect(source.destroyed).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disk gone'));
    warn.mockRestore();
  });
});
