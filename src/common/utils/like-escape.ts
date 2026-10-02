/**
 * Prisma does not escape LIKE wildcards in `contains`: escape `\`, `%` and
 * `_` so that user-typed search text matches literally.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}
