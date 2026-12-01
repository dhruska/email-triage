import {
  readRecruiter,
  type RecruiterDetails,
  type RecruiterPay,
} from '../model/classification.js';
import type { AppSettings } from '../settings.js';

/*
 * Whether recruiter outreach meets the user's criteria. Nothing is set by default, so nothing
 * matches until criteria are added in Settings. Pay is compared per year in one currency; pay in
 * another currency counts as not stated, since converting would mean asking the internet.
 */

export interface RecruiterCriteria {
  /** Per year, in `currency`; null when not set. */
  minPay: number | null;
  currency: string;
  /** Places that suit, matched against the job's location ignoring case. */
  locations: string[];
  /** A remote role suits wherever it's based. */
  remoteOk: boolean;
}

export const HOURS_PER_YEAR = 2080;

/** The top of the pay range per year, or null if pay isn't stated in `currency`. */
export function annualPay(pay: RecruiterPay | null, currency: string): number | null {
  if (!pay || pay.currency !== currency.toUpperCase()) return null;
  const top = pay.max ?? pay.min;
  if (top === null) return null;
  switch (pay.period) {
    case 'year':
      return top;
    case 'month':
      return top * 12;
    case 'hour':
      return top * HOURS_PER_YEAR;
  }
}

export const hasCriteria = (criteria: RecruiterCriteria) =>
  criteria.minPay !== null || criteria.locations.length > 0;

export type CriteriaResult =
  | { matches: true }
  | { matches: false; because: 'no-criteria' | 'no-pay' | 'pay-too-low' | 'location' };

/**
 * A match needs every criterion that's set. Outreach that doesn't state pay never matches, as the
 * spec says; it stays in the log with pay marked unknown.
 */
export function matchCriteria(
  details: RecruiterDetails | null,
  criteria: RecruiterCriteria,
): CriteriaResult {
  if (!hasCriteria(criteria)) return { matches: false, because: 'no-criteria' };
  const pay = annualPay(details?.pay ?? null, criteria.currency);
  if (pay === null) return { matches: false, because: 'no-pay' };
  if (criteria.minPay !== null && pay < criteria.minPay) {
    return { matches: false, because: 'pay-too-low' };
  }
  if (criteria.locations.length > 0) {
    const where = (details?.location ?? '').toLowerCase();
    const placeFits = criteria.locations.some(
      (place) => place.trim() !== '' && where.includes(place.trim().toLowerCase()),
    );
    const remoteFits = criteria.remoteOk && details?.remote === true;
    if (!placeFits && !remoteFits) return { matches: false, because: 'location' };
  }
  return { matches: true };
}

/** The criteria part of the app's settings. */
export const criteriaFrom = (settings: AppSettings): RecruiterCriteria => ({
  minPay: settings.recruiterMinPay,
  currency: settings.recruiterCurrency,
  locations: settings.recruiterLocations,
  remoteOk: settings.recruiterRemoteOk,
});

/** Recruiter details stored in a message's `extracted` column, checked, or null. */
export function recruiterDetailsOf(extracted: unknown): RecruiterDetails | null {
  if (typeof extracted !== 'object' || extracted === null) return null;
  try {
    return readRecruiter((extracted as { recruiter?: unknown }).recruiter);
  } catch {
    return null;
  }
}
