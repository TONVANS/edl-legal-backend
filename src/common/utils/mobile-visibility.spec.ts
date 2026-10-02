import { MOBILE_VISIBLE_DOCUMENT_WHERE } from './mobile-visibility';

describe('MOBILE_VISIBLE_DOCUMENT_WHERE', () => {
  it('is deeply frozen so a query cannot mutate the shared rule', () => {
    const level = MOBILE_VISIBLE_DOCUMENT_WHERE.confidentialityLevel as {
      in: string[];
    };
    expect(Object.isFrozen(MOBILE_VISIBLE_DOCUMENT_WHERE)).toBe(true);
    expect(Object.isFrozen(level)).toBe(true);
    expect(Object.isFrozen(level.in)).toBe(true);
    expect(() => {
      level.in.push('CONFIDENTIAL');
    }).toThrow(TypeError);
  });
});
