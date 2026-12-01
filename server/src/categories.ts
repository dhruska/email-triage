/** The spec's categories, in the order the app shows them. Unsorted mail has no category. */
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

export const isCategory = (value: unknown): value is Category =>
  CATEGORIES.includes(value as Category);
