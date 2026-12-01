import { describe, expect, it } from 'vitest';
import { payLabel } from './pay';

describe('payLabel', () => {
  it('writes ranges and single figures briefly', () => {
    expect(payLabel({ min: 180_000, max: 220_000, currency: 'USD', period: 'year' })).toBe(
      '$180K–$220K a year',
    );
    expect(payLabel({ min: 95, max: null, currency: 'USD', period: 'hour' })).toBe('$95 an hour');
    expect(payLabel({ min: 12_500, max: 12_500, currency: 'USD', period: 'month' })).toBe(
      '$12.5K a month',
    );
    expect(payLabel({ min: 90_000, max: 110_000, currency: 'EUR', period: 'year' })).toBe(
      '€90K–€110K a year',
    );
  });

  it('says when pay isn’t stated', () => {
    expect(payLabel(null)).toBe('Pay not stated');
    expect(payLabel({ min: null, max: null, currency: 'USD', period: 'year' })).toBe(
      'Pay not stated',
    );
  });
});
