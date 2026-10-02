/**
 * Shared multipart/JSON field transforms for the document DTOs. Multipart
 * bodies carry only strings, so numbers and dates are parsed here.
 */
import { derivePublishedYear } from '../../../common/utils/published-year';

export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

// Date-only (`2026-01-31`) or a full date-time WITH a zone designator, so the
// instant never depends on the server timezone.
const ISO_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:[Zz]|[+-](\d{2}):?(\d{2})))?$/;

const MIN_YEAR = 1900;
const MAX_YEAR = 9999;

/**
 * Round-trips the calendar fields so impossible values (`2026-02-30`,
 * `T24:00`, `T12:60`) are rejected instead of being silently rolled over by
 * the Date constructor.
 */
function hasValidFields(match: RegExpExecArray): boolean {
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] =
    match.slice(1).map((part) => (part === undefined ? undefined : +part));
  const check = new Date(0);
  check.setUTCFullYear(year as number, (month as number) - 1, day);
  check.setUTCHours(0, 0, 0, 0);
  const calendarOk =
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === (month as number) - 1 &&
    check.getUTCDate() === day;
  if (!calendarOk) return false;
  if (hour === undefined) return true; // date-only
  return (
    hour <= 23 &&
    (minute as number) <= 59 &&
    (second ?? 0) <= 59 &&
    (offsetHour ?? 0) <= 23 &&
    (offsetMinute ?? 0) <= 59
  );
}

/**
 * Parses an ISO date/date-time string. Anything malformed, impossible, or
 * whose Asia/Vientiane year is outside 1900..9999 is left as text for IsDate
 * to reject (-> 400).
 */
export function parseIsoDate(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  const match = ISO_DATE_PATTERN.exec(text);
  if (!match || !hasValidFields(match)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  const year = derivePublishedYear(date);
  return year >= MIN_YEAR && year <= MAX_YEAR ? date : text;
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
