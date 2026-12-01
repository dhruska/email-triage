import { describe, expect, it } from 'vitest';
import { dueLabel, shortTime, sinceLabel, timeAgo } from './time';

const now = new Date(2026, 11, 1, 15, 0);

describe('shortTime', () => {
  it('shows the time today, the weekday this week, then the date', () => {
    expect(shortTime(new Date(2026, 11, 1, 9, 41).toISOString(), now)).toBe('9:41 AM');
    expect(shortTime(new Date(2026, 10, 28, 9).toISOString(), now)).toBe('Sat');
    expect(shortTime(new Date(2026, 10, 20).toISOString(), now)).toBe('Nov 20');
    expect(shortTime(new Date(2025, 10, 20).toISOString(), now)).toBe('Nov 20, 2025');
  });
});

describe('timeAgo', () => {
  it('says how long ago in plain words', () => {
    expect(timeAgo(new Date(now.getTime() - 20_000).toISOString(), now)).toBe('just now');
    expect(timeAgo(new Date(now.getTime() - 60_000).toISOString(), now)).toBe('1 minute ago');
    expect(timeAgo(new Date(now.getTime() - 3 * 3_600_000).toISOString(), now)).toBe('3 hours ago');
    expect(timeAgo(new Date(now.getTime() - 50 * 3_600_000).toISOString(), now)).toBe('2 days ago');
  });
});

describe('sinceLabel', () => {
  it('says when the digest began, naming the day if it wasn’t today', () => {
    expect(sinceLabel(new Date(2026, 11, 1, 7, 0).toISOString(), now)).toBe('7:00 am');
    expect(sinceLabel(new Date(2026, 10, 30, 18, 0).toISOString(), now)).toBe('6:00 pm yesterday');
    expect(sinceLabel(new Date(2026, 10, 28, 18, 0).toISOString(), now)).toBe('6:00 pm Sat');
  });
});

describe('dueLabel', () => {
  it('says when a bill is due in plain words', () => {
    expect(dueLabel('2026-12-01', now)).toBe('Due today');
    expect(dueLabel('2026-12-02', now)).toBe('Due tomorrow');
    expect(dueLabel('2026-12-03', now)).toBe('Due Thu');
    expect(dueLabel('2026-12-18', now)).toBe('Due Dec 18');
    expect(dueLabel('2026-11-30', now)).toBe('Was due');
  });

  it('counts days correctly across a month end', () => {
    expect(dueLabel('2027-01-01', new Date(2026, 11, 31, 23, 30))).toBe('Due tomorrow');
  });
});
