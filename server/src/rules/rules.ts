import type { Category } from '../categories.js';

/*
 * Rules sort what they can from headers alone; everything else stays Unsorted until the local
 * model arrives in Milestone 3. The order matters: a store's receipt usually has a
 * List-Unsubscribe header too, so receipts are checked before newsletters. Patterns are generic;
 * anything about a particular person (VIPs, sender rules) comes from the database.
 */

/** What rules can see: a message's headers and Gmail's labels, never its body. */
export interface RuleInput {
  fromAddress: string;
  subject: string;
  labelIds: string[];
  listUnsubscribe: string | null;
  precedence: string | null;
  autoSubmitted: string | null;
}

export interface SenderRule {
  /** An address (pat@example.com) or a whole domain (@example.com). */
  match: string;
  category: Category;
}

export interface RuleSettings {
  vipSenders: string[];
  senderRules: SenderRule[];
}

export interface RuleMatch {
  category: Category;
  /** Which rule matched, shown in the app and used to judge rules later. */
  rule: string;
}

const SECURITY =
  /\b(new sign[- ]?in|sign[- ]?in (attempt|alert|from)|security (alert|notice|code)|suspicious (activity|sign[- ]?in)|(reset|change|changed) (your )?password|password (reset|changed?)|verification code|verify (your )?(identity|email|sign[- ]?in)|one[- ]time (pass)?code|login (code|alert)|two[- ]factor|2fa|your (\w+ )?code is)\b/i;
const RECEIPTS =
  /\b(receipt|you paid|you sent \$|payment (received|confirmation|confirmed)|order confirmation|thanks for your (order|purchase)|your purchase)\b/i;
const ORDERS =
  /\b(has shipped|have shipped|shipped:|out for delivery|delivered:|was delivered|has been delivered|tracking (number|update)|order (#|no\.|number|update|status)|your (order|package|shipment))\b/i;
const BILLS =
  /\b(statement (is )?(ready|available)|(bill|payment) (is )?due|amount due|autopay|your (\w+ )?bill\b|minimum payment|invoice)\b/i;

/** How a VIP or sender rule is written: an address (pat@acme.example) or a domain (@acme.example). */
export const SENDER_PATTERN = /^(?:[^\s@]+@|@)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** Whether an address matches a VIP or sender rule. */
export function senderMatches(address: string, match: string): boolean {
  const pattern = match.trim().toLowerCase();
  const from = address.toLowerCase();
  return pattern.startsWith('@') ? from.endsWith(pattern) : from === pattern;
}

/** Sorts one message by its headers, or returns null to leave it Unsorted. */
export function applyRules(message: RuleInput, settings: RuleSettings): RuleMatch | null {
  const from = message.fromAddress.toLowerCase();
  const labels = new Set(message.labelIds);

  if (labels.has('SPAM')) return { category: 'spam', rule: 'gmail-spam' };
  if (settings.vipSenders.some((vip) => senderMatches(from, vip))) {
    return { category: 'needs_you', rule: 'vip' };
  }
  const senderRule = settings.senderRules.find((rule) => senderMatches(from, rule.match));
  if (senderRule) return { category: senderRule.category, rule: 'sender-rule' };

  const subject = message.subject;
  if (SECURITY.test(subject)) return { category: 'security', rule: 'security-subject' };
  if (RECEIPTS.test(subject)) return { category: 'receipts', rule: 'receipt-subject' };
  if (ORDERS.test(subject)) return { category: 'orders', rule: 'order-subject' };
  if (BILLS.test(subject)) return { category: 'bills', rule: 'bill-subject' };

  if (message.listUnsubscribe) return { category: 'newsletters', rule: 'list-unsubscribe' };
  if (/^(bulk|list)$/i.test(message.precedence ?? '')) {
    return { category: 'newsletters', rule: 'bulk-header' };
  }
  if (['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS'].some((l) => labels.has(l))) {
    return { category: 'newsletters', rule: 'gmail-category' };
  }
  if (/^auto-(generated|replied|notified)/i.test(message.autoSubmitted ?? '')) {
    return { category: 'fyi', rule: 'automated' };
  }
  if (labels.has('CATEGORY_UPDATES')) return { category: 'fyi', rule: 'gmail-updates' };
  return null;
}
