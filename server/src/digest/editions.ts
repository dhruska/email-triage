import { TZDate, tz } from '@date-fns/tz';
import { addDays, format } from 'date-fns';

/*
 * The digest has a morning and an evening edition. It's worked out live whenever it's opened; the
 * two times only decide which mail its counts cover. Times are in the Mac's time zone, and date-fns
 * handles the days when the clocks change.
 */

export type EditionName = 'morning' | 'evening';

export interface Edition {
  name: EditionName;
  /** When the edition's window began: the other edition's most recent time. */
  since: Date;
}

export interface DigestTimes {
  /** HH:MM, earlier in the day than `evening`. */
  morning: string;
  evening: string;
}

/** The time zone the Mac is set to, which the worker and web app share. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The instant `time` (HH:MM) falls on the day `day` is in, in `timeZone`, `dayOffset` days later. */
function at(day: TZDate, time: string, dayOffset: number, timeZone: string): Date {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  const local = new TZDate(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() + dayOffset,
    hours,
    minutes,
    0,
    timeZone,
  );
  return new Date(local.getTime());
}

/**
 * The edition showing at `now`: from the morning time until the evening time it's the morning
 * edition, covering mail since the evening before; otherwise the evening edition, covering mail
 * since that day's morning.
 */
export function currentEdition(now: Date, times: DigestTimes, timeZone: string): Edition {
  const today = new TZDate(now.getTime(), timeZone);
  const morning = at(today, times.morning, 0, timeZone);
  const evening = at(today, times.evening, 0, timeZone);
  if (now >= evening) return { name: 'evening', since: morning };
  if (now >= morning) return { name: 'morning', since: at(today, times.evening, -1, timeZone) };
  // Before the morning time, last night's evening edition is still the newest.
  return { name: 'evening', since: at(today, times.morning, -1, timeZone) };
}

/** The date (YYYY-MM-DD) `now` falls on in `timeZone`, `days` days later. */
export function localDate(now: Date, timeZone: string, days = 0): string {
  return format(addDays(now, days, { in: tz(timeZone) }), 'yyyy-MM-dd', { in: tz(timeZone) });
}
