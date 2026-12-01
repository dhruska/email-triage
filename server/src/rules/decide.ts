import type { Category } from '../categories.js';
import type { RuleMatch } from './rules.js';

/*
 * Who decides an email's category, when rules and the local model both have an opinion. The
 * spec's order: the user's own rules and Gmail's spam label always win; otherwise the model wins
 * when it's sure enough; otherwise a built-in rule's category stands; otherwise it's Unsorted.
 * A category the user chose by hand is never changed by any of this (the callers keep it).
 */

/** Rules that come from the user, or from Gmail's own spam filter. The model never overrides them. */
export const OWN_RULES = new Set(['gmail-spam', 'vip', 'sender-rule']);

/** On the first run, rule-sorted mail in these categories still goes to the model, for summaries. */
export const FIRST_RUN_MODEL_CATEGORIES = new Set<Category>([
  'needs_you',
  'bills',
  'security',
  'receipts',
]);

export interface ModelOpinion {
  category: Category;
  confidence: number;
}

export interface Decision {
  category: Category | null;
  /** The rule that decided, 'model', or null for Unsorted. */
  rule: string | null;
  setBy: 'rule' | 'model' | null;
}

export function decideCategory(
  rule: RuleMatch | null,
  model: ModelOpinion | null,
  threshold: number,
): Decision {
  if (rule && OWN_RULES.has(rule.rule)) {
    return { category: rule.category, rule: rule.rule, setBy: 'rule' };
  }
  if (model && model.confidence >= threshold) {
    return { category: model.category, rule: 'model', setBy: 'model' };
  }
  if (rule) return { category: rule.category, rule: rule.rule, setBy: 'rule' };
  return { category: null, rule: null, setBy: null };
}

/**
 * Whether a newly stored email should go to the model. On the first run (the existing inbox),
 * only mail rules couldn't sort and the categories that need a summary; after that, everything.
 * Mail in Gmail's spam is never read.
 */
export function initialClassifyStatus(
  rule: RuleMatch | null,
  labelIds: string[],
  firstRun: boolean,
): 'pending' | 'skipped' {
  if (labelIds.includes('SPAM')) return 'skipped';
  if (!firstRun) return 'pending';
  return rule === null || FIRST_RUN_MODEL_CATEGORIES.has(rule.category) ? 'pending' : 'skipped';
}
