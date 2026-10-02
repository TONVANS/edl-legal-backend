import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Returns `req.user` (set by a passport strategy), or one of its fields:
 * `@CurrentUser()` / `@CurrentUser('id')`. Works for admins and employees.
 */
export const CurrentUser = createParamDecorator(
  (field: string | undefined, ctx: ExecutionContext): unknown => {
    const request = ctx.switchToHttp().getRequest<Request>();
    const user = request.user as Record<string, unknown> | undefined;
    return field ? user?.[field] : user;
  },
);
