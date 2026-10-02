export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  success: true;
  data: T[];
  meta: PaginationMeta;
}

/**
 * List-endpoint convention: handlers return `{ success: true, data, meta }`
 * through this helper. `TransformInterceptor` passes results that already
 * carry a boolean `success` through unchanged (still converting BigInt), so
 * the interceptor needs no list-specific knowledge.
 */
export function paginated<T>(
  data: T[],
  total: number,
  page: number,
  limit: number,
): PaginatedResponse<T> {
  return {
    success: true,
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}
