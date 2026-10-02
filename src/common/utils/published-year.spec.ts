import { derivePublishedYear } from './published-year';

describe('derivePublishedYear', () => {
  it('uses the Asia/Vientiane (UTC+7) calendar year', () => {
    expect(derivePublishedYear(new Date('2025-12-31T16:59:59Z'))).toBe(2025);
    expect(derivePublishedYear(new Date('2025-12-31T17:00:00Z'))).toBe(2026);
    expect(derivePublishedYear(new Date('2026-06-15T00:00:00Z'))).toBe(2026);
  });
});
