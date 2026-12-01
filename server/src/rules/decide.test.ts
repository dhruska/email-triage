import { describe, expect, it } from 'vitest';
import { decideCategory, initialClassifyStatus } from './decide.js';

const sure = { category: 'recruiter' as const, confidence: 0.9 };
const unsure = { category: 'recruiter' as const, confidence: 0.5 };

describe('decideCategory', () => {
  it.each(['vip', 'sender-rule', 'gmail-spam'])(
    'lets the user’s own %s rule win over the model',
    (rule) => {
      expect(decideCategory({ category: 'needs_you', rule }, sure, 0.7)).toEqual({
        category: 'needs_you',
        rule,
        setBy: 'rule',
      });
    },
  );

  it('lets a sure model win over a built-in rule', () => {
    expect(
      decideCategory({ category: 'newsletters', rule: 'list-unsubscribe' }, sure, 0.7),
    ).toEqual({
      category: 'recruiter',
      rule: 'model',
      setBy: 'model',
    });
  });

  it('keeps a built-in rule’s category when the model isn’t sure', () => {
    expect(decideCategory({ category: 'fyi', rule: 'automated' }, unsure, 0.7)).toEqual({
      category: 'fyi',
      rule: 'automated',
      setBy: 'rule',
    });
  });

  it('leaves mail Unsorted when no rule matched and the model isn’t sure', () => {
    expect(decideCategory(null, unsure, 0.7)).toEqual({ category: null, rule: null, setBy: null });
    expect(decideCategory(null, null, 0.7)).toEqual({ category: null, rule: null, setBy: null });
  });

  it('treats a confidence exactly at the threshold as sure', () => {
    expect(decideCategory(null, { category: 'bills', confidence: 0.7 }, 0.7).category).toBe(
      'bills',
    );
  });
});

describe('initialClassifyStatus', () => {
  const rule = (category: 'newsletters' | 'bills') => ({ category, rule: 'test' });

  it('on the first run, sends only unsorted mail and the categories that need a summary', () => {
    expect(initialClassifyStatus(null, ['INBOX'], true)).toBe('pending');
    expect(initialClassifyStatus(rule('bills'), ['INBOX'], true)).toBe('pending');
    expect(initialClassifyStatus(rule('newsletters'), ['INBOX'], true)).toBe('skipped');
  });

  it('after the first run, sends every new email', () => {
    expect(initialClassifyStatus(rule('newsletters'), ['INBOX'], false)).toBe('pending');
  });

  it('never sends mail in Gmail’s spam', () => {
    expect(initialClassifyStatus(null, ['SPAM'], false)).toBe('skipped');
    expect(initialClassifyStatus(null, ['SPAM'], true)).toBe('skipped');
  });
});
