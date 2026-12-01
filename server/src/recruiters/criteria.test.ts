import { describe, expect, it } from 'vitest';
import type { RecruiterDetails } from '../model/classification.js';
import { annualPay, matchCriteria, type RecruiterCriteria } from './criteria.js';

const job = (overrides: Partial<RecruiterDetails> = {}): RecruiterDetails => ({
  company: 'Acme',
  role: 'Staff PM',
  level: 'Staff',
  pay: { min: 150_000, max: 190_000, currency: 'USD', period: 'year' },
  location: 'Seattle, WA',
  remote: false,
  ...overrides,
});
const NONE: RecruiterCriteria = { minPay: null, currency: 'USD', locations: [], remoteOk: false };

describe('annualPay', () => {
  it('uses the top of the range, per year', () => {
    expect(annualPay({ min: 150_000, max: 190_000, currency: 'USD', period: 'year' }, 'USD')).toBe(
      190_000,
    );
    expect(annualPay({ min: 150_000, max: null, currency: 'USD', period: 'year' }, 'USD')).toBe(
      150_000,
    );
  });

  it('turns hourly and monthly pay into yearly', () => {
    expect(annualPay({ min: 80, max: 100, currency: 'USD', period: 'hour' }, 'USD')).toBe(208_000);
    expect(annualPay({ min: null, max: 15_000, currency: 'USD', period: 'month' }, 'USD')).toBe(
      180_000,
    );
  });

  it('treats pay in another currency, or none, as not stated', () => {
    expect(annualPay({ min: 1, max: 2, currency: 'EUR', period: 'year' }, 'USD')).toBeNull();
    expect(annualPay(null, 'USD')).toBeNull();
    expect(annualPay({ min: null, max: null, currency: 'USD', period: 'year' }, 'USD')).toBeNull();
  });
});

describe('matchCriteria', () => {
  it('matches nothing until criteria are set', () => {
    expect(matchCriteria(job(), NONE)).toEqual({ matches: false, because: 'no-criteria' });
    expect(matchCriteria(job(), { ...NONE, remoteOk: true })).toEqual({
      matches: false,
      because: 'no-criteria',
    });
  });

  it('matches when the top of the range reaches the minimum', () => {
    expect(matchCriteria(job(), { ...NONE, minPay: 180_000 })).toEqual({ matches: true });
    expect(matchCriteria(job(), { ...NONE, minPay: 190_000 })).toEqual({ matches: true });
    expect(matchCriteria(job(), { ...NONE, minPay: 200_000 })).toEqual({
      matches: false,
      because: 'pay-too-low',
    });
  });

  it('never matches when pay isn’t stated', () => {
    expect(matchCriteria(job({ pay: null }), { ...NONE, minPay: 1 })).toEqual({
      matches: false,
      because: 'no-pay',
    });
    expect(matchCriteria(job({ pay: null }), { ...NONE, locations: ['Seattle'] })).toEqual({
      matches: false,
      because: 'no-pay',
    });
    expect(matchCriteria(null, { ...NONE, minPay: 1 })).toEqual({
      matches: false,
      because: 'no-pay',
    });
  });

  it('matches a location that mentions one of the places, ignoring case', () => {
    const near = { ...NONE, locations: ['seattle', 'Portland'] };
    expect(matchCriteria(job(), near)).toEqual({ matches: true });
    expect(matchCriteria(job({ location: 'Austin, TX' }), near)).toEqual({
      matches: false,
      because: 'location',
    });
    expect(matchCriteria(job({ location: null }), near)).toEqual({
      matches: false,
      because: 'location',
    });
  });

  it('lets a remote role match anywhere when remote is fine', () => {
    const criteria = { ...NONE, locations: ['Seattle'], remoteOk: true };
    expect(matchCriteria(job({ location: 'Austin, TX', remote: true }), criteria)).toEqual({
      matches: true,
    });
    expect(
      matchCriteria(job({ location: 'Austin, TX', remote: true }), {
        ...criteria,
        remoteOk: false,
      }),
    ).toEqual({ matches: false, because: 'location' });
    expect(matchCriteria(job({ location: 'Austin, TX', remote: null }), criteria)).toEqual({
      matches: false,
      because: 'location',
    });
  });

  it('needs every criterion that’s set', () => {
    const both = { ...NONE, minPay: 180_000, locations: ['Seattle'] };
    expect(matchCriteria(job(), both)).toEqual({ matches: true });
    expect(matchCriteria(job({ location: 'Austin' }), both).matches).toBe(false);
    expect(
      matchCriteria(job({ pay: { min: 100, max: 120, currency: 'USD', period: 'year' } }), both)
        .matches,
    ).toBe(false);
  });

  it('compares pay in the chosen currency', () => {
    const euros = job({ pay: { min: 90_000, max: 110_000, currency: 'EUR', period: 'year' } });
    expect(matchCriteria(euros, { ...NONE, minPay: 100_000, currency: 'EUR' })).toEqual({
      matches: true,
    });
    expect(matchCriteria(euros, { ...NONE, minPay: 100_000 })).toEqual({
      matches: false,
      because: 'no-pay',
    });
  });
});
