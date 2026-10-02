import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalStorageDriver } from './drivers/local.driver';
import { S3StorageDriver } from './drivers/s3.driver';
import { createStorageDriver } from './storage.module';
import { StorageService } from './storage.service';

const configOf = (values: Record<string, string>) =>
  ({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
    getOrThrow: (key: string) => {
      if (values[key] === undefined) throw new Error(`${key} missing`);
      return values[key];
    },
  }) as unknown as ConfigService;

describe('createStorageDriver', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'edl-storage-module-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('defaults to the local driver', () => {
    const driver = createStorageDriver(configOf({ STORAGE_LOCAL_ROOT: root }));
    expect(driver).toBeInstanceOf(LocalStorageDriver);
    expect(driver).toBeInstanceOf(StorageService);
  });

  it('selects the s3 driver', () => {
    const driver = createStorageDriver(
      configOf({
        STORAGE_DRIVER: 's3',
        S3_ENDPOINT: 'http://10.0.0.3:9000',
        MINIO_ACCESS_KEY: 'ak',
        MINIO_SECRET_KEY: 'sk',
      }),
    );
    expect(driver).toBeInstanceOf(S3StorageDriver);
  });

  it('fails fast when the local root is missing', () => {
    expect(() => createStorageDriver(configOf({}))).toThrow(
      /STORAGE_LOCAL_ROOT/,
    );
  });
});
