import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  ServerSideEncryption,
} from '@aws-sdk/client-s3';
import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import {
  assertValidStorageKey,
  assertValidYear,
  StorageRange,
  StorageService,
} from '../storage.service';

export interface S3DriverOptions {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Server-side encryption algorithm (e.g. AES256); empty disables it. */
  sse?: string;
}

/** S3-compatible driver, used against a private MinIO bucket (TOR 6.5.5, 7.3). */
export class S3StorageDriver extends StorageService {
  readonly client: S3Client;
  private readonly bucket: string;
  private readonly sse?: ServerSideEncryption;

  constructor(options: S3DriverOptions) {
    super();
    this.bucket = options.bucket;
    this.sse = options.sse ? (options.sse as ServerSideEncryption) : undefined;
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
  }

  async putPdf(buffer: Buffer, year: number): Promise<string> {
    assertValidYear(year);
    const key = `documents/${year}/${randomUUID()}.pdf`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: 'application/pdf',
        ...(this.sse ? { ServerSideEncryption: this.sse } : {}),
      }),
    );
    return key;
  }

  async getObjectStream(key: string, range?: StorageRange): Promise<Readable> {
    assertValidStorageKey(key);
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        }),
      );
      if (!response.Body) {
        throw new NotFoundException('File not found in storage');
      }
      return response.Body as Readable;
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      // Only a missing key is a 404 for the caller; other 404s (NoSuchBucket,
      // ...) are configuration errors and must surface as 500.
      const { name } = error as { name?: string };
      if (name === 'NoSuchKey' || name === 'NotFound') {
        throw new NotFoundException('File not found in storage');
      }
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    assertValidStorageKey(key);
    // S3 DeleteObject succeeds for a missing key, so this is idempotent.
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}
