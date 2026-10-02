import { parseRange } from './range';

describe('parseRange', () => {
  it.each([
    ['bytes=0-99', 1000, { start: 0, end: 99 }],
    ['bytes=0-0', 1000, { start: 0, end: 0 }],
    ['bytes=500-', 1000, { start: 500, end: 999 }],
    ['bytes=999-', 1000, { start: 999, end: 999 }],
    ['bytes=-100', 1000, { start: 900, end: 999 }],
    ['bytes=-5000', 1000, { start: 0, end: 999 }],
    ['bytes=0-99999', 1000, { start: 0, end: 999 }],
    ['bytes=0-999', 1000, { start: 0, end: 999 }],
    ['  bytes=10-20  ', 1000, { start: 10, end: 20 }],
    ['bytes=0-0', 1, { start: 0, end: 0 }],
  ])('parses %s (size %i)', (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected);
  });

  it.each([
    ['empty header', '', 1000],
    ['wrong unit', 'items=0-5', 1000],
    ['no dash', 'bytes=5', 1000],
    ['both bounds empty', 'bytes=-', 1000],
    ['zero suffix', 'bytes=-0', 1000],
    ['start beyond size', 'bytes=1000-', 1000],
    ['start beyond size with end', 'bytes=2000-3000', 1000],
    ['start after end', 'bytes=10-5', 1000],
    ['multi range', 'bytes=0-1,5-9', 1000],
    ['negative start', 'bytes=-1-5', 1000],
    ['letters', 'bytes=a-b', 1000],
    ['spaces inside', 'bytes=0 - 5', 1000],
    ['uppercase unit', 'BYTES=0-5', 1000],
    ['empty file, open range', 'bytes=0-', 0],
    ['empty file, suffix', 'bytes=-5', 0],
    ['empty file, closed range', 'bytes=0-0', 0],
    ['start beyond MAX_SAFE_INTEGER', 'bytes=9007199254740993-', 1000],
    ['end beyond MAX_SAFE_INTEGER', 'bytes=0-9007199254740993', 1000],
    ['suffix beyond MAX_SAFE_INTEGER', 'bytes=-9007199254740993', 1000],
    ['absurdly long digits', `bytes=0-${'9'.repeat(400)}`, 1000],
  ])('returns null for %s', (_label, header, size) => {
    expect(parseRange(header, size)).toBeNull();
  });

  it('returns null for a non-positive or non-finite size', () => {
    expect(parseRange('bytes=0-1', -1)).toBeNull();
    expect(parseRange('bytes=0-1', Number.NaN)).toBeNull();
  });
});
