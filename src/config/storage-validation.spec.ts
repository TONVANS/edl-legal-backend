import { validationSchema } from './validation.schema';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db?schema=public',
  JWT_ADMIN_SECRET: 'a'.repeat(40),
  EDL_CORE_JWT_ISSUER: 'edl-core-dev',
  EDL_CORE_JWT_SECRET: 'b'.repeat(40),
};

type Result = { error?: Error; value: Record<string, unknown> };
const validate = (extra: Record<string, string>): Result =>
  validationSchema.validate({ ...base, ...extra });

describe('validationSchema (storage)', () => {
  it('defaults to the local driver and requires STORAGE_LOCAL_ROOT', () => {
    expect(validate({}).error?.message).toMatch(/STORAGE_LOCAL_ROOT/);
    const { error, value } = validate({ STORAGE_LOCAL_ROOT: '/srv/uploads' });
    expect(error).toBeUndefined();
    expect(value.STORAGE_DRIVER).toBe('local');
  });

  it('rejects an unknown driver', () => {
    expect(
      validate({ STORAGE_DRIVER: 'gcs', STORAGE_LOCAL_ROOT: '/srv/u' }).error,
    ).toBeDefined();
  });

  it('requires endpoint and credentials for s3, not the local root', () => {
    expect(validate({ STORAGE_DRIVER: 's3' }).error?.message).toMatch(
      /S3_ENDPOINT/,
    );
    expect(
      validate({
        STORAGE_DRIVER: 's3',
        S3_ENDPOINT: 'http://10.0.0.3:9000',
        MINIO_ACCESS_KEY: 'ak',
      }).error?.message,
    ).toMatch(/MINIO_SECRET_KEY/);
  });

  it('accepts a full s3 config and applies defaults', () => {
    const { error, value } = validate({
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'http://10.0.0.3:9000',
      MINIO_ACCESS_KEY: 'ak',
      MINIO_SECRET_KEY: 'sk',
    });
    expect(error).toBeUndefined();
    expect(value).toMatchObject({
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'edl-legal-docs',
      S3_SSE: 'AES256',
    });
  });

  it('allows an empty S3_SSE to disable encryption', () => {
    const { error, value } = validate({
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'http://10.0.0.3:9000',
      MINIO_ACCESS_KEY: 'ak',
      MINIO_SECRET_KEY: 'sk',
      S3_SSE: '',
    });
    expect(error).toBeUndefined();
    expect(value.S3_SSE).toBe('');
  });

  it('accepts aws:kms and rejects unknown S3_SSE values', () => {
    const s3 = {
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'http://10.0.0.3:9000',
      MINIO_ACCESS_KEY: 'ak',
      MINIO_SECRET_KEY: 'sk',
    };
    expect(validate({ ...s3, S3_SSE: 'aws:kms' }).error).toBeUndefined();
    expect(validate({ ...s3, S3_SSE: 'AES128' }).error).toBeDefined();
  });
});
