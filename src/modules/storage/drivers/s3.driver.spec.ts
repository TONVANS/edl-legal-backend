import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { NotFoundException } from '@nestjs/common';
import { Readable } from 'stream';
import { S3DriverOptions, S3StorageDriver } from './s3.driver';

const KEY = 'documents/2026/00000000-0000-4000-8000-000000000000.pdf';

const options: S3DriverOptions = {
  endpoint: 'http://10.0.0.3:9000',
  region: 'us-east-1',
  bucket: 'edl-legal-docs',
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sse: 'AES256',
};

describe('S3StorageDriver', () => {
  let send: jest.SpyInstance;

  beforeEach(() => {
    send = jest.spyOn(S3Client.prototype, 'send');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const commandOf = (callIndex = 0) =>
    (
      send.mock.calls[callIndex] as [
        { input: Record<string, unknown> } & object,
      ]
    )[0];

  it('configures path-style addressing against the endpoint', async () => {
    const driver = new S3StorageDriver(options);
    expect(driver.client.config.forcePathStyle).toBe(true);
    expect(await driver.client.config.region()).toBe('us-east-1');
    const endpoint = await driver.client.config.endpoint?.();
    expect(endpoint?.hostname).toBe('10.0.0.3');
    expect(endpoint?.port).toBe(9000);
  });

  it('puts a PDF with content type and SSE', async () => {
    send.mockResolvedValue({});
    const driver = new S3StorageDriver(options);
    const body = Buffer.from('%PDF-1.7');

    const key = await driver.putPdf(body, 2026);

    expect(key).toMatch(/^documents\/2026\/[0-9a-f-]{36}\.pdf$/);
    expect(commandOf()).toBeInstanceOf(PutObjectCommand);
    expect(commandOf().input).toEqual({
      Bucket: 'edl-legal-docs',
      Key: key,
      Body: body,
      ContentType: 'application/pdf',
      ServerSideEncryption: 'AES256',
    });
  });

  it('omits SSE when disabled', async () => {
    send.mockResolvedValue({});
    const driver = new S3StorageDriver({ ...options, sse: '' });
    await driver.putPdf(Buffer.from('%PDF-1.7'), 2026);
    expect(commandOf().input).not.toHaveProperty('ServerSideEncryption');
  });

  it('gets the full object without a Range header', async () => {
    const body = Readable.from(['x']);
    send.mockResolvedValue({ Body: body });
    const driver = new S3StorageDriver(options);

    await expect(driver.getObjectStream(KEY)).resolves.toBe(body);
    expect(commandOf()).toBeInstanceOf(GetObjectCommand);
    expect(commandOf().input).toEqual({ Bucket: 'edl-legal-docs', Key: KEY });
  });

  it('gets a byte range with an inclusive Range header', async () => {
    send.mockResolvedValue({ Body: Readable.from(['x']) });
    const driver = new S3StorageDriver(options);
    await driver.getObjectStream(KEY, { start: 2, end: 5 });
    expect(commandOf().input).toEqual({
      Bucket: 'edl-legal-docs',
      Key: KEY,
      Range: 'bytes=2-5',
    });
  });

  it('maps NoSuchKey to NotFoundException', async () => {
    send.mockRejectedValue(
      Object.assign(new Error('nope'), {
        name: 'NoSuchKey',
        $metadata: { httpStatusCode: 404 },
      }),
    );
    const driver = new S3StorageDriver(options);
    await expect(driver.getObjectStream(KEY)).rejects.toThrow(
      new NotFoundException('File not found in storage'),
    );
  });

  it('maps NotFound (HeadObject-style) to NotFoundException', async () => {
    send.mockRejectedValue(
      Object.assign(new Error('nope'), {
        name: 'NotFound',
        $metadata: { httpStatusCode: 404 },
      }),
    );
    const driver = new S3StorageDriver(options);
    await expect(driver.getObjectStream(KEY)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('does not map other 404s such as NoSuchBucket', async () => {
    const error = Object.assign(new Error('bucket missing'), {
      name: 'NoSuchBucket',
      $metadata: { httpStatusCode: 404 },
    });
    send.mockRejectedValue(error);
    const driver = new S3StorageDriver(options);
    const result = driver.getObjectStream(KEY);
    await expect(result).rejects.toBe(error);
    await expect(result).rejects.not.toBeInstanceOf(NotFoundException);
  });

  it('propagates other storage errors', async () => {
    send.mockRejectedValue(
      Object.assign(new Error('boom'), {
        name: 'InternalError',
        $metadata: { httpStatusCode: 500 },
      }),
    );
    const driver = new S3StorageDriver(options);
    await expect(driver.getObjectStream(KEY)).rejects.toThrow('boom');
  });

  it('deletes an object', async () => {
    send.mockResolvedValue({});
    const driver = new S3StorageDriver(options);
    await driver.deleteObject(KEY);
    expect(commandOf()).toBeInstanceOf(DeleteObjectCommand);
    expect(commandOf().input).toEqual({ Bucket: 'edl-legal-docs', Key: KEY });
  });

  it('rejects invalid keys before calling S3', async () => {
    const driver = new S3StorageDriver(options);
    await expect(driver.getObjectStream('../x')).rejects.toThrow(
      /Invalid storage key/,
    );
    await expect(driver.deleteObject('../x')).rejects.toThrow(
      /Invalid storage key/,
    );
    expect(send).not.toHaveBeenCalled();
  });
});
