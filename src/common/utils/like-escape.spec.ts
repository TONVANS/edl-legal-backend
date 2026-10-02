import { escapeLike } from './like-escape';

const BS = String.fromCharCode(92); // a single backslash

describe('escapeLike', () => {
  it('escapes backslash, percent and underscore', () => {
    expect(escapeLike(`50%_off${BS}now`)).toBe(
      `50${BS}%${BS}_off${BS}${BS}now`,
    );
  });
  it('leaves other text (including Lao) untouched', () => {
    expect(escapeLike('ຂໍ້ຕົກລົງ EDL.HR')).toBe('ຂໍ້ຕົກລົງ EDL.HR');
  });
});
