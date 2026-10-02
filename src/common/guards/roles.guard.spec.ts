import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminRole } from '../../generated/prisma/client';
import { Roles } from '../decorators/roles.decorator';
import { RolesGuard } from './roles.guard';

class OpenController {
  open(): void {}

  @Roles(AdminRole.ADMIN)
  adminOnly(): void {}

  @Roles(AdminRole.ADMIN, AdminRole.OFFICER)
  anyAdmin(): void {}
}

@Roles(AdminRole.ADMIN)
class AdminOnlyController {
  inherits(): void {}

  @Roles(AdminRole.OFFICER)
  overrides(): void {}
}

function context(
  controller: new () => object,
  handlerName: string,
  user?: { role: AdminRole },
): ExecutionContext {
  const handler = (controller.prototype as Record<string, () => void>)[
    handlerName
  ];
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it('allows any authenticated admin when no @Roles is present', () => {
    expect(
      guard.canActivate(
        context(OpenController, 'open', { role: AdminRole.OFFICER }),
      ),
    ).toBe(true);
  });

  it('allows a user whose role is listed', () => {
    expect(
      guard.canActivate(
        context(OpenController, 'adminOnly', { role: AdminRole.ADMIN }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        context(OpenController, 'anyAdmin', { role: AdminRole.OFFICER }),
      ),
    ).toBe(true);
  });

  it('rejects a user whose role is not listed', () => {
    expect(
      guard.canActivate(
        context(OpenController, 'adminOnly', { role: AdminRole.OFFICER }),
      ),
    ).toBe(false);
  });

  it('rejects when a role is required but there is no user', () => {
    expect(guard.canActivate(context(OpenController, 'adminOnly'))).toBe(false);
  });

  it('reads class-level @Roles and lets a handler override it', () => {
    expect(
      guard.canActivate(
        context(AdminOnlyController, 'inherits', { role: AdminRole.OFFICER }),
      ),
    ).toBe(false);
    expect(
      guard.canActivate(
        context(AdminOnlyController, 'overrides', { role: AdminRole.OFFICER }),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        context(AdminOnlyController, 'overrides', { role: AdminRole.ADMIN }),
      ),
    ).toBe(false);
  });
});
