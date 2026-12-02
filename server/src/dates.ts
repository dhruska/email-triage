import { tz } from '@date-fns/tz';
import { addDays, format } from 'date-fns';

/*
 * Dates in the Mac's time zone, which the worker and web app share. date-fns handles the days
 * when the clocks change.
 */

/** The time zone the Mac is set to. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The date (YYYY-MM-DD) `now` falls on in `timeZone`, `days` days later. */
export function localDate(now: Date, timeZone: string, days = 0): string {
  return format(addDays(now, days, { in: tz(timeZone) }), 'yyyy-MM-dd', { in: tz(timeZone) });
}
