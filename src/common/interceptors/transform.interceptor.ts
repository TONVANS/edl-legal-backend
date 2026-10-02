import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ApiResponse<T = unknown> {
  success: true;
  data: T;
  meta?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasBooleanSuccess(value: unknown): boolean {
  return isPlainObject(value) && typeof value.success === 'boolean';
}

/** Recursively converts BigInt to string (JSON cannot serialize BigInt). */
function serializeBigInt(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeBigInt);
  }
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = serializeBigInt(item);
    }
    return result;
  }
  return value;
}

@Injectable()
export class TransformInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(
      map((result: unknown) => {
        // Handlers that write the response themselves (@Res()) return undefined.
        if (result === undefined) {
          return result;
        }
        // Already-enveloped results keep their shape, but values are still
        // converted (a BigInt would otherwise crash JSON serialization).
        if (hasBooleanSuccess(result)) {
          return serializeBigInt(result);
        }
        return { success: true, data: serializeBigInt(result) };
      }),
    );
  }
}
