import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LocalStorageDriver } from './drivers/local.driver';
import { S3StorageDriver } from './drivers/s3.driver';
import { StorageService } from './storage.service';

export function createStorageDriver(config: ConfigService): StorageService {
  if (config.get<string>('STORAGE_DRIVER', 'local') === 's3') {
    return new S3StorageDriver({
      endpoint: config.getOrThrow<string>('S3_ENDPOINT'),
      region: config.get<string>('S3_REGION', 'us-east-1'),
      bucket: config.get<string>('S3_BUCKET', 'edl-legal-docs'),
      accessKeyId: config.getOrThrow<string>('MINIO_ACCESS_KEY'),
      secretAccessKey: config.getOrThrow<string>('MINIO_SECRET_KEY'),
      sse: config.get<string>('S3_SSE', 'AES256'),
    });
  }
  return new LocalStorageDriver(
    config.getOrThrow<string>('STORAGE_LOCAL_ROOT'),
  );
}

@Global()
@Module({
  providers: [
    {
      provide: StorageService,
      inject: [ConfigService],
      useFactory: createStorageDriver,
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}
