import { describe, expect, it } from 'vitest';
import { currentEdition, localDate } from './editions.js';

const TIMES = { morning: '07:00', evening: '18:00' };
const NEW_YORK = 'America/New_York';

describe('currentEdition', () => {
  it('shows the morning edition between the two times, covering mail since last evening', () => {
    expect(currentEdition(new Date('2026-12-01T15:00:00Z'), TIMES, NEW_YORK)).toEqual({
      name: 'morning',
      since: new Date('2026-11-30T23:00:00Z'), // 18:00 the day before, in New York
    });
  });

  it('starts the morning edition exactly at the morning time', () => {
    expect(currentEdition(new Date('2026-12-01T12:00:00Z'), TIMES, NEW_YORK).name).toBe('morning');
    expect(currentEdition(new Date('2026-12-01T11:59:59Z'), TIMES, NEW_YORK).name).toBe('evening');
  });

  it('shows the evening edition after the evening time, covering mail since the morning', () => {
    expect(currentEdition(new Date('2026-12-01T23:30:00Z'), TIMES, NEW_YORK)).toEqual({
      name: 'evening',
      since: new Date('2026-12-01T12:00:00Z'),
    });
  });

  it('keeps last night’s evening edition after midnight and before the morning time', () => {
    // 01:30 on 2 December in New York.
    expect(currentEdition(new Date('2026-12-02T06:30:00Z'), TIMES, NEW_YORK)).toEqual({
      name: 'evening',
      since: new Date('2026-12-01T12:00:00Z'),
    });
  });

  it('crosses the start of a month and a year', () => {
    expect(currentEdition(new Date('2027-01-01T15:00:00Z'), TIMES, NEW_YORK).since).toEqual(
      new Date('2026-12-31T23:00:00Z'),
    );
  });

  it('uses local time on the day the clocks go forward', () => {
    // 8 March 2026: New York moves from UTC−5 to UTC−4 at 02:00.
    expect(currentEdition(new Date('2026-03-08T15:00:00Z'), TIMES, NEW_YORK)).toEqual({
      name: 'morning',
      since: new Date('2026-03-07T23:00:00Z'), // 18:00 on the 7th, still UTC−5
    });
    expect(currentEdition(new Date('2026-03-08T11:00:00Z'), TIMES, NEW_YORK).name).toBe('morning');
  });

  it('uses local time on the day the clocks go back', () => {
    // 1 November 2026: New York moves from UTC−4 to UTC−5 at 02:00.
    expect(currentEdition(new Date('2026-11-01T23:30:00Z'), TIMES, NEW_YORK)).toEqual({
      name: 'evening',
      since: new Date('2026-11-01T12:00:00Z'), // 07:00, now UTC−5
    });
    expect(currentEdition(new Date('2026-11-01T11:30:00Z'), TIMES, NEW_YORK).name).toBe('evening');
  });

  it('follows other times and time zones', () => {
    const edition = currentEdition(
      new Date('2026-12-01T08:00:00Z'),
      { morning: '06:30', evening: '20:15' },
      'Asia/Tokyo',
    );
    // 17:00 in Tokyo: the morning edition, since 20:15 the evening before.
    expect(edition).toEqual({ name: 'morning', since: new Date('2026-11-30T11:15:00Z') });
  });
});

describe('localDate', () => {
  it('gives the date in the time zone, not in UTC', () => {
    expect(localDate(new Date('2026-12-02T03:00:00Z'), NEW_YORK)).toBe('2026-12-01');
    expect(localDate(new Date('2026-12-02T03:00:00Z'), 'UTC')).toBe('2026-12-02');
  });

  it('counts days ahead across a month end', () => {
    expect(localDate(new Date('2026-11-29T15:00:00Z'), NEW_YORK, 3)).toBe('2026-12-02');
  });
});
