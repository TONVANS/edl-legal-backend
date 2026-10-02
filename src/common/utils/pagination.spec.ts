import { paginated } from './pagination';

describe('paginated', () => {
  it('wraps data with the pagination meta', () => {
    expect(paginated(['a', 'b'], 45, 2, 20)).toEqual({
      success: true,
      data: ['a', 'b'],
      meta: { total: 45, page: 2, limit: 20, totalPages: 3 },
    });
  });

  it('reports zero pages for an empty result', () => {
    expect(paginated([], 0, 1, 20).meta.totalPages).toBe(0);
  });
});
