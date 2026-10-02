export interface ByteRange {
  start: number;
  end: number;
}

const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

/**
 * Parses a single-range `bytes=` header (RFC 9110 14.1.2) against a resource
 * of `size` bytes. Supports `a-b`, `a-` and suffix `-n`; `end` is inclusive and
 * clamped to `size - 1`. Returns null for anything malformed or unsatisfiable
 * (multi-range, bad units, numbers beyond MAX_SAFE_INTEGER, empty resource), in
 * which case callers answer 416.
 */
export function parseRange(header: string, size: number): ByteRange | null {
  if (!Number.isSafeInteger(size) || size <= 0) return null;

  const match = RANGE_PATTERN.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  const startNum = rawStart === '' ? undefined : Number(rawStart);
  const endNum = rawEnd === '' ? undefined : Number(rawEnd);
  if (startNum !== undefined && !Number.isSafeInteger(startNum)) return null;
  if (endNum !== undefined && !Number.isSafeInteger(endNum)) return null;

  let start: number;
  let end: number;
  if (startNum === undefined) {
    // Suffix range: the last N bytes.
    const suffix = endNum as number;
    if (suffix === 0) return null;
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = startNum;
    end = endNum === undefined ? size - 1 : Math.min(endNum, size - 1);
  }

  if (start >= size || start > end) return null;
  return { start, end };
}
