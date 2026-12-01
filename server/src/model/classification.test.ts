import { describe, expect, it } from 'vitest';
import { BadReplyError, parseClassification } from './classification.js';

const reply = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    category: 'bills',
    confidence: 0.86,
    summary: 'Acme statement: $42.10 due December 15.',
    flags: { priority: false, deadline: '2026-12-15', amount: { value: 42.1, currency: 'USD' } },
    recruiter: null,
    ...overrides,
  });

describe('parseClassification', () => {
  it('reads a reply that fits the schema', () => {
    expect(parseClassification(reply())).toEqual({
      category: 'bills',
      confidence: 0.86,
      summary: 'Acme statement: $42.10 due December 15.',
      flags: { priority: false, deadline: '2026-12-15', amount: { value: 42.1, currency: 'USD' } },
      recruiter: null,
    });
  });

  it('keeps recruiter details only for recruiter mail', () => {
    const recruiter = {
      company: ' Acme ',
      role: 'Staff PM',
      level: 'Staff',
      pay: { min: 210000, max: 240000, currency: 'usd', period: 'year' },
      location: null,
      remote: true,
    };
    expect(parseClassification(reply({ category: 'recruiter', recruiter })).recruiter).toEqual({
      company: 'Acme',
      role: 'Staff PM',
      level: 'Staff',
      pay: { min: 210000, max: 240000, currency: 'USD', period: 'year' },
      location: null,
      remote: true,
    });
    expect(parseClassification(reply({ category: 'bills', recruiter })).recruiter).toBeNull();
  });

  it('trims a long summary to one line of 200 characters', () => {
    const { summary } = parseClassification(
      reply({ summary: `Line one\nline two ${'x'.repeat(300)}` }),
    );
    expect(summary.startsWith('Line one line two')).toBe(true);
    expect(summary).toHaveLength(200);
  });

  it('drops a deadline that isn’t a real date instead of failing', () => {
    const flags = { priority: true, deadline: '2026-02-30', amount: null };
    expect(parseClassification(reply({ flags })).flags.deadline).toBeNull();
  });

  it.each([
    ['text that isn’t JSON', 'Sure! It is a bill.'],
    ['an unknown category', reply({ category: 'shopping' })],
    ['a confidence outside 0 to 1', reply({ confidence: 1.2 })],
    ['no flags', reply({ flags: undefined })],
    [
      'a priority flag that isn’t true or false',
      reply({ flags: { priority: 'yes', deadline: null, amount: null } }),
    ],
    [
      'a currency that isn’t a three-letter code',
      reply({ flags: { priority: false, deadline: null, amount: { value: 3, currency: '$' } } }),
    ],
  ])('rejects a reply with %s', (problem, text) => {
    expect(() => parseClassification(text)).toThrow(BadReplyError);
    expect(() => parseClassification(text)).toThrow(problem);
  });

  it('never quotes the reply in its error', () => {
    const secret = 'Pat’s confidential account number 12345678';
    expect(() => parseClassification(`not json ${secret}`)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('12345678') }),
    );
  });
});
