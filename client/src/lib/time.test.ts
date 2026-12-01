import { describe, expect, it } from 'vitest';
import { shortTime, timeAgo } from './time';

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
