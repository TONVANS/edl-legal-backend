import { SetMetadata } from '@nestjs/common';
import { AdminRole } from '../../generated/prisma/client';

export const ROLES_KEY = 'roles';

/** Restricts a route to the given admin roles (no decorator = any admin). */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);
