import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import {
  assertValidStorageKey,
  assertValidYear,
  StorageRange,
  StorageService,
} from '../storage.service';

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  if (relative === '') return true;
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * Filesystem driver for development. Files live under an absolute root that
 * must be OUTSIDE the project directory so they can never be served or
 * committed by accident (TOR 7.3).
 */
export class LocalStorageDriver extends StorageService {
  private readonly root: string;

  constructor(root: string) {
    super();
    if (!root || !path.isAbsolute(root)) {
      throw new Error('STORAGE_LOCAL_ROOT must be an absolute path');
    }
    const resolved = path.resolve(root);
    if (isInside(path.resolve(process.cwd()), resolved)) {
      throw new Error(
        'STORAGE_LOCAL_ROOT must be outside the application working directory',
      );
    }
    fs.mkdirSync(resolved, { recursive: true });
    this.root = resolved;
  }

  async putPdf(buffer: Buffer, year: number): Promise<string> {
    assertValidYear(year);
    const key = `documents/${year}/${randomUUID()}.pdf`;
    const target = this.resolveKey(key);
    const tmp = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.promises.writeFile(tmp, buffer);
      await fs.promises.rename(tmp, target);
    } catch (error) {
      // Cleanup is best effort: never mask the original write/rename error.
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    return key;
  }

  async getObjectStream(key: string, range?: StorageRange): Promise<Readable> {
    const target = this.resolveKey(key);
    try {
      const stat = await fs.promises.stat(target);
      if (!stat.isFile())
        throw new NotFoundException('File not found in storage');
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException('File not found in storage');
      }
      throw error;
    }
    return fs.createReadStream(
      target,
      range ? { start: range.start, end: range.end } : undefined,
    );
  }

  async deleteObject(key: string): Promise<void> {
    await fs.promises.rm(this.resolveKey(key), { force: true });
  }

  private resolveKey(key: string): string {
    assertValidStorageKey(key);
    const resolved = path.resolve(this.root, key);
    if (!isInside(this.root, resolved) || resolved === this.root) {
      throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
    }
    return resolved;
  }
}
