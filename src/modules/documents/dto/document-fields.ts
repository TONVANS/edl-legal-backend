/**
 * Shared multipart/JSON field transforms for the document DTOs. Multipart
 * bodies carry only strings, so numbers and dates are parsed here.
 */

export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

// Date-only (`2026-01-31`) or a full date-time WITH a zone designator, so the
// instant never depends on the server timezone.
const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[Tt]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:[Zz]|[+-]\d{2}:?\d{2}))?$/;

/** Parses an ISO date/date-time string; anything else is left for IsDate to reject. */
export function parseIsoDate(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return ISO_DATE_PATTERN.test(text) ? new Date(text) : text;
}

export const toIsoDate = ({ value }: { value: unknown }): unknown =>
  parseIsoDate(value);

/** Create: an empty string means "not provided". */
export const emptyToUndefined = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** Update: an empty string (or null) means "clear the field". */
export const emptyToNull = ({ value }: { value: unknown }): unknown =>
  value === null || (typeof value === 'string' && value.trim() === '')
    ? null
    : value;

/** Create: optional ISO date; empty string = not provided. */
export const optionalIsoDate = ({ value }: { value: unknown }): unknown =>
  parseIsoDate(emptyToUndefined({ value }));

/** Update: nullable ISO date; empty string or null = clear. */
export const nullableIsoDate = ({ value }: { value: unknown }): unknown =>
  parseIsoDate(emptyToNull({ value }));

/** Numeric strings to numbers; garbage becomes NaN so IsInt rejects it. */
export const toNumber = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? Number(value.trim() === '' ? NaN : value) : value;

export const optionalNumber = ({ value }: { value: unknown }): unknown =>
  toNumber({ value: emptyToUndefined({ value }) });

export const nullableNumber = ({ value }: { value: unknown }): unknown => {
  const cleared = emptyToNull({ value });
  return cleared === null ? null : toNumber({ value: cleared });
};

/** `ValidateIf` predicate: validate unless the field was omitted. */
export const provided = (_: unknown, value: unknown): boolean =>
  value !== undefined;

/** `ValidateIf` predicate: validate unless the field was omitted or cleared. */
export const providedAndNotNull = (_: unknown, value: unknown): boolean =>
  value !== undefined && value !== null;
