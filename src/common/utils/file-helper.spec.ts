import { BadRequestException } from '@nestjs/common';
import { assertValidPdf, MAX_PDF_SIZE, sanitizeFileName } from './file-helper';

const pdf = (extra = 'rest of file') => Buffer.from(`%PDF-1.7\n${extra}`);
const file = (buffer: Buffer, originalname = 'a.pdf') => ({
  buffer,
  size: buffer.length,
  originalname,
});

describe('assertValidPdf', () => {
  it('accepts a buffer starting with %PDF-', () => {
    expect(() => assertValidPdf(file(pdf()))).not.toThrow();
  });

  it('does not trust the extension or name', () => {
    expect(() => assertValidPdf(file(pdf(), 'a.txt'))).not.toThrow();
    expect(() =>
      assertValidPdf(file(Buffer.from('MZ\x90\x00 not a pdf'), 'a.pdf')),
    ).toThrow(BadRequestException);
  });

  it('rejects a missing file', () => {
    expect(() => assertValidPdf(undefined)).toThrow(BadRequestException);
  });

  it('rejects an empty file', () => {
    expect(() => assertValidPdf(file(Buffer.alloc(0)))).toThrow(
      BadRequestException,
    );
  });

  it('rejects when the magic bytes are not at offset 0', () => {
    expect(() =>
      assertValidPdf(file(Buffer.from('\n%PDF-1.4 late magic'))),
    ).toThrow(BadRequestException);
  });

  it('rejects a buffer shorter than the magic bytes', () => {
    expect(() => assertValidPdf(file(Buffer.from('%PDF')))).toThrow(
      BadRequestException,
    );
  });

  it('accepts exactly MAX_PDF_SIZE and rejects one byte more', () => {
    expect(MAX_PDF_SIZE).toBe(50 * 1024 * 1024);
    const ok = { buffer: pdf(), size: MAX_PDF_SIZE, originalname: 'a.pdf' };
    expect(() => assertValidPdf(ok)).not.toThrow();
    expect(() => assertValidPdf({ ...ok, size: MAX_PDF_SIZE + 1 })).toThrow(
      BadRequestException,
    );
  });

  it('rejects when the real buffer exceeds the limit even if size lies', () => {
    const big = Buffer.alloc(MAX_PDF_SIZE + 1);
    big.write('%PDF-');
    expect(() =>
      assertValidPdf({ buffer: big, size: 10, originalname: 'a.pdf' }),
    ).toThrow(BadRequestException);
  });
});

describe('sanitizeFileName', () => {
  const latin1 = (utf8: string) => Buffer.from(utf8, 'utf8').toString('latin1');

  it('keeps a plain name', () => {
    expect(sanitizeFileName('report.pdf')).toBe('report.pdf');
  });

  it('decodes multer latin1 names back to UTF-8 (Lao)', () => {
    expect(sanitizeFileName(latin1('ເອກະສານ ກົດໝາຍ.pdf'))).toBe(
      'ເອກະສານ ກົດໝາຍ.pdf',
    );
  });

  it.each([
    ['../../a.pdf', 'a.pdf'],
    ['..\\..\\a.pdf', 'a.pdf'],
    ['C:\\x\\y.pdf', 'y.pdf'],
    ['/etc/passwd', 'passwd'],
    ['dir/sub/file.pdf', 'file.pdf'],
  ])('keeps the basename only for %s', (input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it('strips control characters and collapses whitespace', () => {
    expect(sanitizeFileName('a\u0000b\u001f\u007fc  \t d\n.pdf')).toBe(
      'abc d .pdf',
    );
  });

  it.each(['', '   ', '..', '.', '/', '\u0000'])(
    'falls back to document.pdf for %j',
    (input) => {
      expect(sanitizeFileName(input)).toBe('document.pdf');
    },
  );

  it('caps at 255 chars keeping the .pdf extension', () => {
    const out = sanitizeFileName(`${'a'.repeat(400)}.pdf`);
    expect(out).toHaveLength(255);
    expect(out.endsWith('.pdf')).toBe(true);
  });

  it('caps a name without extension at 255 chars', () => {
    expect(sanitizeFileName('b'.repeat(400))).toHaveLength(255);
  });

  it('caps multi-byte names without splitting a code point', () => {
    const out = sanitizeFileName(`${'ກ'.repeat(400)}.pdf`);
    expect(out.length).toBeLessThanOrEqual(255);
    expect(out.endsWith('.pdf')).toBe(true);
    expect(out).not.toContain('\uFFFD');
  });
});
