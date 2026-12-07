/** The spec's categories, in the order the inbox shows them. Matches server/src/categories.ts. */
export const CATEGORIES = [
  'needs_you',
  'bills',
  'security',
  'recruiter',
  'receipts',
  'orders',
  'newsletters',
  'fyi',
  'spam',
] as const;

export type Category = (typeof CATEGORIES)[number];

/** A filter: a category, Unsorted, mail you kept, or everything. */
export type Filter = Category | 'unsorted' | 'kept' | 'all';

export const CATEGORY_NAMES: Record<Category | 'unsorted', string> = {
  needs_you: 'Needs you',
  bills: 'Bills & statements',
  security: 'Security',
  recruiter: 'Recruiter',
  receipts: 'Receipts',
  orders: 'Orders & shipping',
  newsletters: 'Newsletters & promos',
  fyi: 'FYI',
  spam: 'Spam',
  unsorted: 'Unsorted',
};

/** Why a message is where it is, in words. */
export function sortedBecause(
  rule: string | null,
  setBy: string | null,
  confidence: number | null = null,
): string {
  if (setBy === 'user') return 'You chose this category';
  switch (rule) {
    case 'vip':
      return 'From a VIP sender';
    case 'sender-rule':
      return 'Your rule for this sender';
    case 'security-subject':
      return 'Looks like a security alert';
    case 'receipt-subject':
      return 'Looks like a receipt';
    case 'order-subject':
      return 'Looks like an order update';
    case 'bill-subject':
      return 'Looks like a bill or statement';
    case 'list-unsubscribe':
      return 'Has an unsubscribe link';
    case 'bulk-header':
      return 'Sent as bulk mail';
    case 'gmail-category':
      return 'Gmail put it in Promotions, Social or Forums';
    case 'automated':
      return 'An automated message';
    case 'gmail-updates':
      return 'Gmail put it in Updates';
    case 'gmail-spam':
      return 'Gmail marked it as spam';
    case 'model':
      return confidence === null
        ? 'Sorted by the local model'
        : `Sorted by the local model (${Math.round(confidence * 100)}% sure)`;
    default:
      return confidence === null ? 'No rule matched yet' : 'The local model wasn’t sure';
  }
}
