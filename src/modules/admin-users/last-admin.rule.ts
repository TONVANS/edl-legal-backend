import { AdminRole } from '../../generated/prisma/client';

export interface AdminState {
  role: AdminRole;
  isActive: boolean;
}

/**
 * True when applying `next` to `target` would leave the system without any
 * active ADMIN. `activeAdminIds` is the set of currently active ADMIN users
 * (read under a lock, see AdminUsersService.update).
 */
export function wouldLeaveNoActiveAdmin(
  activeAdminIds: readonly string[],
  target: AdminState & { id: string },
  next: AdminState,
): boolean {
  const isActiveAdmin = (state: AdminState) =>
    state.role === AdminRole.ADMIN && state.isActive;

  if (!isActiveAdmin(target) || isActiveAdmin(next)) {
    return false; // the target was not counted, or still counts afterwards
  }
  return activeAdminIds.filter((id) => id !== target.id).length === 0;
}
