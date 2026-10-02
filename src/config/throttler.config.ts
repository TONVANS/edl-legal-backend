import { ThrottlerModule } from '@nestjs/throttler';

/**
 * Throttling is opt-in: the guard is NOT global. Routes that need it apply
 * `@UseGuards(ThrottlerGuard)` + `@Throttle(...)` themselves (login/refresh).
 * The default below is only a fallback for such routes.
 *
 * Exported as one shared DynamicModule so every importer gets the same
 * instance (and therefore the same in-memory storage).
 */
export const AppThrottlerModule = ThrottlerModule.forRoot([
  { name: 'default', ttl: 60_000, limit: 60 },
]);
