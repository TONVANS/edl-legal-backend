import { NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { LocalStorageDriver } from './local.driver';

const collect = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

describe('LocalStorageDriver', () => {
  let root: string;
  let driver: LocalStorageDriver;
  const content = Buffer.from('%PDF-1.7\n0123456789abcdef');

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'edl-storage-'));
    driver = new LocalStorageDriver(root);
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  it('puts, reads (full and range) and deletes idempotently', async () => {
    const key = await driver.putPdf(content, 2026);
    expect(key).toMatch(/^documents\/2026\/[0-9a-f-]{36}\.pdf$/);

    expect(await collect(await driver.getObjectStream(key))).toEqual(content);
    expect(
      await collect(await driver.getObjectStream(key, { start: 2, end: 5 })),
    ).toEqual(content.subarray(2, 6));

    await driver.deleteObject(key);
    await expect(driver.getObjectStream(key)).rejects.toThrow(
      NotFoundException,
    );
    await expect(driver.deleteObject(key)).resolves.toBeUndefined();
  });

  it('rethrows the original error when temp-file cleanup also fails', async () => {
    const renameError = new Error('rename failed');
    jest.spyOn(fs.promises, 'rename').mockRejectedValue(renameError);
    jest.spyOn(fs.promises, 'rm').mockRejectedValue(new Error('rm failed'));
    try {
      await expect(driver.putPdf(content, 2026)).rejects.toBe(renameError);
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('generates a unique key per upload', async () => {
    const a = await driver.putPdf(content, 2026);
    const b = await driver.putPdf(content, 2026);
    expect(a).not.toBe(b);
  });

  it('leaves no temp files behind after a write', async () => {
    const key = await driver.putPdf(content, 2026);
    const dir = path.join(root, path.dirname(key));
    expect(await fs.promises.readdir(dir)).toEqual([path.basename(key)]);
  });

  it('throws NotFound for a well-formed key that does not exist', async () => {
    await expect(
      driver.getObjectStream(
        'documents/2026/00000000-0000-4000-8000-000000000000.pdf',
      ),
    ).rejects.toThrow(new NotFoundException('File not found in storage'));
  });

  it('rejects an invalid year', async () => {
    await expect(driver.putPdf(content, 26)).rejects.toThrow(/year/);
    await expect(driver.putPdf(content, 2026.5)).rejects.toThrow(/year/);
  });

  it.each([
    '../../etc/passwd',
    'documents/2026/../../../x.pdf',
    'documents/2026/..%2f..%2fa.pdf',
    '/documents/2026/00000000-0000-4000-8000-000000000000.pdf',
    'documents/26/00000000-0000-4000-8000-000000000000.pdf',
    'documents/2026/00000000-0000-4000-8000-000000000000.txt',
    'documents/2026/00000000-0000-4000-8000-000000000000.pdf\n',
    'documents\\2026\\00000000-0000-4000-8000-000000000000.pdf',
    'other/2026/00000000-0000-4000-8000-000000000000.pdf',
    '',
  ])('rejects malicious/invalid key %j', async (key) => {
    await expect(driver.getObjectStream(key)).rejects.toThrow(
      /Invalid storage key/,
    );
    await expect(driver.deleteObject(key)).rejects.toThrow(
      /Invalid storage key/,
    );
  });

  it('refuses a root inside the working directory', () => {
    expect(() => new LocalStorageDriver(process.cwd())).toThrow(
      /working directory/,
    );
    expect(
      () => new LocalStorageDriver(path.join(process.cwd(), 'uploads')),
    ).toThrow(/working directory/);
  });

  it('refuses a relative root', () => {
    expect(() => new LocalStorageDriver('uploads')).toThrow(/absolute/);
    expect(() => new LocalStorageDriver('')).toThrow(/absolute/);
  });

  it('creates the root directory when missing', () => {
    const nested = path.join(root, 'a', 'b');
    new LocalStorageDriver(nested);
    expect(fs.statSync(nested).isDirectory()).toBe(true);
  });
});
