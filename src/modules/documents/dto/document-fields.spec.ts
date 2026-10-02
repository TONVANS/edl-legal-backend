import { parseIsoDate } from './document-fields';

describe('parseIsoDate', () => {
  it.each([
    ['2026-01-31', '2026-01-31T00:00:00.000Z'],
    ['2026-03-01T00:00:00Z', '2026-03-01T00:00:00.000Z'],
    ['2026-03-01T07:00:00+07:00', '2026-03-01T00:00:00.000Z'],
    ['2026-03-01T07:00+0700', '2026-03-01T00:00:00.000Z'],
    ['2024-02-29', '2024-02-29T00:00:00.000Z'], // leap day
    ['2026-12-31T23:59:59.999Z', '2026-12-31T23:59:59.999Z'],
    ['1900-01-01T00:00:00Z', '1900-01-01T00:00:00.000Z'],
    ['9999-12-31T00:00:00Z', '9999-12-31T00:00:00.000Z'],
  ])('parses %s', (input, iso) => {
    const parsed = parseIsoDate(input);
    expect(parsed).toBeInstanceOf(Date);
    expect((parsed as Date).toISOString()).toBe(iso);
  });

  it.each([
    '2026-02-30',
    '2026-02-29', // not a leap year
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
    '2026-01-01T24:00Z',
    '2026-01-01T24:00:00Z',
    '2026-01-01T12:60Z',
    '2026-01-01T12:00:60Z',
    '2026-01-01T25:00:00Z',
    '2026-01-01T12:00:00+25:00',
    '2026-01-01T12:00:00+07:60',
  ])(
    'leaves the impossible date %s as text so validation rejects it',
    (input) => {
      expect(parseIsoDate(input)).toBe(input);
    },
  );

  it.each([
    '0000-01-01',
    '1899-12-30', // still 1899 in Vientiane
    '9999-12-31T18:00:00Z', // already year 10000 in Vientiane
  ])('rejects %s because the Vientiane year is outside 1900..9999', (input) => {
    expect(parseIsoDate(input)).toBe(input);
  });

  it('accepts the Vientiane year boundaries', () => {
    // Already 1900-01-01 in Vientiane (whichever historic offset tzdata uses).
    expect(parseIsoDate('1899-12-31T23:00:00Z')).toBeInstanceOf(Date);
    // 9999-12-31T16:59:59Z is still 9999-12-31 in Vientiane.
    expect(parseIsoDate('9999-12-31T16:59:59Z')).toBeInstanceOf(Date);
  });

  it('passes non-strings through and trims', () => {
    expect(parseIsoDate(undefined)).toBeUndefined();
    expect(parseIsoDate(5)).toBe(5);
    expect(parseIsoDate(' 2026-01-31 ')).toBeInstanceOf(Date);
  });
});
