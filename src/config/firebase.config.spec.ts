import { normalizeFirebasePrivateKey } from './firebase.config';

describe('normalizeFirebasePrivateKey', () => {
  it('strips surrounding double quotes and expands escaped newlines', () => {
    const raw =
      '"-----BEGIN PRIVATE KEY-----\\nLINE1\\nLINE2\\n-----END PRIVATE KEY-----\\n"';
    expect(normalizeFirebasePrivateKey(raw)).toBe(
      '-----BEGIN PRIVATE KEY-----\nLINE1\nLINE2\n-----END PRIVATE KEY-----\n',
    );
  });

  it('strips surrounding single quotes and expands escaped newlines', () => {
    const raw =
      "'-----BEGIN PRIVATE KEY-----\\nLINE1\\n-----END PRIVATE KEY-----'";
    expect(normalizeFirebasePrivateKey(raw)).toBe(
      '-----BEGIN PRIVATE KEY-----\nLINE1\n-----END PRIVATE KEY-----',
    );
  });

  it('leaves already unquoted PEM intact while expanding escaped newlines', () => {
    const raw = '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----';
    expect(normalizeFirebasePrivateKey(raw)).toBe(
      '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----',
    );
  });
});
