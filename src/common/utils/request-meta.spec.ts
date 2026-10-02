import { getRequestMeta } from './request-meta';

describe('getRequestMeta', () => {
  it('reads ip and user agent', () => {
    expect(
      getRequestMeta({ ip: '10.1.2.3', headers: { 'user-agent': 'jest/1' } }),
    ).toEqual({ ipAddress: '10.1.2.3', userAgent: 'jest/1' });
  });

  it('truncates the ip to 45 characters', () => {
    const meta = getRequestMeta({ ip: 'x'.repeat(60), headers: {} });
    expect(meta.ipAddress).toHaveLength(45);
  });

  it('leaves missing values undefined', () => {
    expect(getRequestMeta({ headers: {} })).toEqual({
      ipAddress: undefined,
      userAgent: undefined,
    });
  });
});
