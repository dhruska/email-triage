import { describe, expect, it } from 'vitest';
import { localDate } from './dates.js';

const NEW_YORK = 'America/New_York';

describe('localDate', () => {
  it('gives the date in the time zone, not in UTC', () => {
    expect(localDate(new Date('2026-12-02T03:00:00Z'), NEW_YORK)).toBe('2026-12-01');
    expect(localDate(new Date('2026-12-02T03:00:00Z'), 'UTC')).toBe('2026-12-02');
  });

  it('counts days ahead across a month end', () => {
    expect(localDate(new Date('2026-11-29T15:00:00Z'), NEW_YORK, 3)).toBe('2026-12-02');
  });
});
