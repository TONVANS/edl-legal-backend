import {
  MOBILE_CURRENT_DOCUMENT_WHERE,
  MOBILE_VISIBLE_DOCUMENT_WHERE,
} from './mobile-visibility';

describe('MOBILE_VISIBLE_DOCUMENT_WHERE', () => {
  it('is deeply frozen so a query cannot mutate the shared rule', () => {
    const level = MOBILE_VISIBLE_DOCUMENT_WHERE.confidentialityLevel as {
      in: string[];
    };
    expect(Object.isFrozen(MOBILE_VISIBLE_DOCUMENT_WHERE)).toBe(true);
    expect(Object.isFrozen(level)).toBe(true);
    expect(Object.isFrozen(level.in)).toBe(true);
    expect(level.in).toEqual(['PUBLIC']);
    expect(() => {
      level.in.push('INTERNAL');
    }).toThrow(TypeError);
  });

  it('opens PUBLISHED and SUPERSEDED, never drafts', () => {
    expect(MOBILE_VISIBLE_DOCUMENT_WHERE.status).toEqual({
      in: ['PUBLISHED', 'SUPERSEDED'],
    });
    expect(MOBILE_VISIBLE_DOCUMENT_WHERE.deletedAt).toBeNull();
  });

  it('narrows to versions in force for listings, keeping the other rules', () => {
    expect(MOBILE_CURRENT_DOCUMENT_WHERE).toEqual({
      ...MOBILE_VISIBLE_DOCUMENT_WHERE,
      status: 'PUBLISHED',
    });
    expect(Object.isFrozen(MOBILE_CURRENT_DOCUMENT_WHERE)).toBe(true);
  });
});
