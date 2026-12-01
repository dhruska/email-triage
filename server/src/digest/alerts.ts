import type { RecruiterDetails } from '../model/classification.js';
import { matchCriteria, type RecruiterCriteria } from '../recruiters/criteria.js';
import { senderMatches } from '../rules/rules.js';
import type { AppSettings } from '../settings.js';

/*
 * The Priority strip: which inbox mail deserves an alert, and why. Worked out live from what's
 * stored, so changing a setting changes the strip at once. An alert lasts until the email leaves
 * the inbox or is dismissed; reading it doesn't clear it.
 */

export type AlertReason = 'vip' | 'security' | 'bill-due' | 'priority' | 'recruiter-match';

/** What an alert needs to know about an email; never its body. */
export interface AlertInput {
  fromAddress: string;
  subject: string;
  category: string | null;
  priority: boolean;
  /** YYYY-MM-DD, from the model. */
  deadline: string | null;
  /** Job details, for Recruiter mail. */
  recruiter?: RecruiterDetails | null;
}

export type AlertSettings = Pick<
  AppSettings,
  'alertVip' | 'alertSecurity' | 'alertBills' | 'alertPriority'
> & {
  vipSenders: string[];
  /** Off, or no criteria, means no recruiter-match alerts. */
  alertRecruiter?: boolean;
  recruiterCriteria?: RecruiterCriteria;
};

/**
 * A new sign-in or a password reset. Verification and two-factor codes don't alert: you asked for
 * those yourself.
 */
export const SIGN_IN_OR_RESET =
  /\b(new (sign[- ]?in|login|device)|sign[- ]?in (attempt|alert|from|to|on)|signed in|log[- ]?in (alert|attempt|from)|suspicious (activity|sign[- ]?in|log[- ]?in)|unusual (activity|sign[- ]?in)|(reset|change|changed|update) (your |of your )?password|password (reset|change|changed|was changed|updated))\b/i;

/**
 * Why an email is on the Priority strip, or an empty list when it isn't. `today` and `lastDueDay`
 * are YYYY-MM-DD in the Mac's time zone: a bill alerts from `billDueDays` before its due date
 * until the end of that day.
 */
export function alertsFor(
  message: AlertInput,
  settings: AlertSettings,
  today: string,
  lastDueDay: string,
): AlertReason[] {
  const reasons: AlertReason[] = [];
  if (
    settings.alertVip &&
    settings.vipSenders.some((vip) => senderMatches(message.fromAddress, vip))
  ) {
    reasons.push('vip');
  }
  if (
    settings.alertSecurity &&
    message.category === 'security' &&
    SIGN_IN_OR_RESET.test(message.subject)
  ) {
    reasons.push('security');
  }
  if (
    settings.alertBills &&
    message.category === 'bills' &&
    message.deadline !== null &&
    message.deadline >= today &&
    message.deadline <= lastDueDay
  ) {
    reasons.push('bill-due');
  }
  if (settings.alertPriority && message.priority) reasons.push('priority');
  if (
    settings.alertRecruiter &&
    settings.recruiterCriteria &&
    message.category === 'recruiter' &&
    matchCriteria(message.recruiter ?? null, settings.recruiterCriteria).matches
  ) {
    reasons.push('recruiter-match');
  }
  return reasons;
}
