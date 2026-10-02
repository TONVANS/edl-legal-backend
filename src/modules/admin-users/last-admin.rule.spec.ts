import { AdminRole } from '../../generated/prisma/client';
import { wouldLeaveNoActiveAdmin } from './last-admin.rule';

const A = { id: 'a', role: AdminRole.ADMIN, isActive: true };

describe('wouldLeaveNoActiveAdmin', () => {
  it('blocks demoting the only active admin', () => {
    expect(
      wouldLeaveNoActiveAdmin(['a'], A, {
        role: AdminRole.OFFICER,
        isActive: true,
      }),
    ).toBe(true);
  });

  it('blocks deactivating the only active admin', () => {
    expect(
      wouldLeaveNoActiveAdmin(['a'], A, {
        role: AdminRole.ADMIN,
        isActive: false,
      }),
    ).toBe(true);
  });

  it('blocks demoting and deactivating at once', () => {
    expect(
      wouldLeaveNoActiveAdmin(['a'], A, {
        role: AdminRole.OFFICER,
        isActive: false,
      }),
    ).toBe(true);
  });

  it('allows the change while another active admin remains', () => {
    expect(
      wouldLeaveNoActiveAdmin(['a', 'b'], A, {
        role: AdminRole.OFFICER,
        isActive: true,
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoActiveAdmin(['a', 'b'], A, {
        role: AdminRole.ADMIN,
        isActive: false,
      }),
    ).toBe(false);
  });

  it('allows changes that keep the target an active admin', () => {
    expect(
      wouldLeaveNoActiveAdmin(['a'], A, {
        role: AdminRole.ADMIN,
        isActive: true,
      }),
    ).toBe(false);
  });

  it('ignores targets that are not active admins', () => {
    const officer = { id: 'o', role: AdminRole.OFFICER, isActive: true };
    const inactiveAdmin = { id: 'i', role: AdminRole.ADMIN, isActive: false };
    expect(
      wouldLeaveNoActiveAdmin(['a'], officer, {
        role: AdminRole.OFFICER,
        isActive: false,
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoActiveAdmin([], inactiveAdmin, {
        role: AdminRole.OFFICER,
        isActive: false,
      }),
    ).toBe(false);
  });
});
