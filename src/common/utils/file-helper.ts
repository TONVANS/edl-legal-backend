import { BadRequestException } from '@nestjs/common';

export const MAX_PDF_SIZE = 50 * 1024 * 1024;
const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
const MAX_FILE_NAME_LENGTH = 255;
const FALLBACK_FILE_NAME = 'document.pdf';

export interface UploadedPdfLike {
  buffer: Buffer;
  size: number;
  originalname: string;
}

/**
 * Validates an uploaded PDF by content only (TOR 7.3): present, non-empty,
 * within 50 MB and starting with the `%PDF-` signature. The mimetype and the
 * file extension are client-controlled and deliberately ignored.
 */
export function assertValidPdf(file: UploadedPdfLike | undefined): void {
  if (!file?.buffer) {
    throw new BadRequestException('A PDF file is required');
  }
  const length = Math.max(file.buffer.length, file.size ?? 0);
  if (file.buffer.length === 0 || length === 0) {
    throw new BadRequestException('The uploaded file is empty');
  }
  if (length > MAX_PDF_SIZE) {
    throw new BadRequestException(
      `The file exceeds the maximum size of ${MAX_PDF_SIZE / (1024 * 1024)} MB`,
    );
  }
  if (
    file.buffer.length < PDF_MAGIC.length ||
    !file.buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
  ) {
    throw new BadRequestException('The uploaded file is not a valid PDF');
  }
}

const REPLACEMENT_CHAR = String.fromCharCode(0xfffd);

/** Multer hands over originalname as latin1-decoded bytes; recover UTF-8. */
function decodeMulterName(name: string): string {
  // A char above U+00FF means the name is already properly decoded.
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) > 0xff) return name;
  }
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes(REPLACEMENT_CHAR) ? name : decoded;
}

function truncate(name: string, max: number): string {
  if (name.length <= max) return name;
  const ext = /\.pdf$/i.exec(name)?.[0] ?? '';
  let stem = name.slice(0, max - ext.length);
  // Do not leave half of a surrogate pair behind.
  if (/[\uD800-\uDBFF]$/.test(stem)) stem = stem.slice(0, -1);
  return stem + ext;
}

/**
 * Produces a safe display file name: basename only, no control characters or
 * path separators, collapsed whitespace, at most 255 chars (keeping `.pdf`).
 */
export function sanitizeFileName(name: string): string {
  const base = decodeMulterName(name ?? '')
    .split(/[\\/]/)
    .pop() as string;
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '' || /^\.+$/.test(cleaned)) return FALLBACK_FILE_NAME;
  return truncate(cleaned, MAX_FILE_NAME_LENGTH).trim() || FALLBACK_FILE_NAME;
}
