import { parseDurationSeconds } from './duration';

describe('parseDurationSeconds', () => {
  it.each([
    ['900', 900],
    [900, 900],
    ['30s', 30],
    ['15m', 900],
    ['2h', 7200],
    ['7d', 604800],
  ])('parses %p', (input, expected) => {
    expect(parseDurationSeconds(input)).toBe(expected);
  });

  it.each(['', 'abc', '15x', '-5m', '1.5h'])('rejects %p', (input) => {
    expect(() => parseDurationSeconds(input)).toThrow(/Invalid duration/);
  });
});
