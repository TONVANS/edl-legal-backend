const VIENTIANE_YEAR = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Vientiane',
  year: 'numeric',
});

/**
 * Calendar year of `effectiveDate` in Asia/Vientiane (UTC+7, no DST), per
 * TOR §2.1. Computed explicitly so it never depends on the server timezone.
 */
export function derivePublishedYear(effectiveDate: Date): number {
  return Number(VIENTIANE_YEAR.format(effectiveDate));
}
