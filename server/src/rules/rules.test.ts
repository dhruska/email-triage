import { describe, expect, it } from 'vitest';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { parseAddress } from '../gmail/headers.js';
import { applyRules, type RuleInput, type RuleSettings } from './rules.js';

const none: RuleSettings = { vipSenders: [], senderRules: [] };

function input(overrides: Partial<RuleInput>): RuleInput {
  return {
    fromAddress: 'someone@example.com',
    subject: 'Hello',
    labelIds: ['INBOX'],
    listUnsubscribe: null,
    precedence: null,
    autoSubmitted: null,
    ...overrides,
  };
}

/** The made-up sample mail, as rules see it. */
async function sampleInputs(): Promise<Map<string, RuleInput>> {
  const mailbox = new FakeMailbox();
  seedMailbox(mailbox, new Date('2026-12-01T12:00:00Z'));
  const response = await mailbox.handle(
    new Request('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=500', {
      headers: { authorization: 'Bearer test' },
    }),
  );
  const { messages } = (await response.json()) as { messages: Array<{ id: string }> };
  const inputs = new Map<string, RuleInput>();
  for (const { id } of messages) {
    const full = await (
      await mailbox.handle(
        new Request(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata`,
          {
            headers: { authorization: 'Bearer test' },
          },
        ),
      )
    ).json();
    const header = (name: string) =>
      full.payload.headers.find((h: { name: string }) => h.name === name)?.value ?? null;
    inputs.set(header('Subject'), {
      fromAddress: parseAddress(header('From')).address,
      subject: header('Subject'),
      labelIds: full.labelIds,
      listUnsubscribe: header('List-Unsubscribe'),
      precedence: header('Precedence'),
      autoSubmitted: header('Auto-Submitted'),
    });
  }
  return inputs;
}

describe('applyRules on the sample mail', () => {
  it.each([
    ['New sign-in to your Acme account', 'security', 'security-subject'],
    ['Your verification code is 000000', 'security', 'security-subject'],
    ['Reset your password', 'security', 'security-subject'],
    ['Receipt for your Acme order #10482', 'receipts', 'receipt-subject'],
    ['You paid Jordan Lee $25.00', 'receipts', 'receipt-subject'],
    ['Your Acme order #10482 has shipped', 'orders', 'order-subject'],
    ['Delivered: your package is at the front door', 'orders', 'order-subject'],
    ['Your November statement is ready', 'bills', 'bill-subject'],
    ['Your water bill is due December 5', 'bills', 'bill-subject'],
    ['Autopay scheduled for your card', 'bills', 'bill-subject'],
    ['Acme Weekly: 5 ideas for a cozy winter', 'newsletters', 'list-unsubscribe'],
    ['Ends tonight: 30% off everything', 'newsletters', 'list-unsubscribe'],
    ['Reminder: Dentist at 9:00 AM tomorrow', 'fyi', 'automated'],
    ['Your storage is 80% full', 'fyi', 'gmail-updates'],
  ])('sorts “%s” as %s', async (subject, category, rule) => {
    const message = (await sampleInputs()).get(subject)!;
    expect(applyRules(message, none)).toEqual({ category, rule });
  });

  it.each([
    'Dinner Saturday?',
    'Staff PM role at Acme (remote)',
    'Field trip form due Friday',
    'Quick question about the proposal',
    'You have been selected!!! Claim now',
  ])('leaves “%s” Unsorted for the model', async (subject) => {
    expect(applyRules((await sampleInputs()).get(subject)!, none)).toBeNull();
  });
});

describe('the user’s own rules', () => {
  it('puts VIP senders in Needs you, ahead of every other rule', () => {
    const settings = { ...none, vipSenders: ['Pat@Example.com'] };
    expect(
      applyRules(
        input({ fromAddress: 'pat@example.com', subject: 'Reset your password' }),
        settings,
      ),
    ).toEqual({
      category: 'needs_you',
      rule: 'vip',
    });
  });

  it('matches sender rules by address or by whole domain', () => {
    const settings: RuleSettings = {
      vipSenders: [],
      senderRules: [
        { match: 'jobs@example.com', category: 'recruiter' },
        { match: '@talent.example.com', category: 'recruiter' },
      ],
    };
    expect(applyRules(input({ fromAddress: 'jobs@example.com' }), settings)?.category).toBe(
      'recruiter',
    );
    expect(applyRules(input({ fromAddress: 'riley@talent.example.com' }), settings)?.rule).toBe(
      'sender-rule',
    );
    expect(applyRules(input({ fromAddress: 'riley@nottalent.example.com' }), settings)).toBeNull();
  });
});

describe('header rules', () => {
  it('treats bulk mail as newsletters even without List-Unsubscribe', () => {
    expect(applyRules(input({ precedence: 'bulk' }), none)?.rule).toBe('bulk-header');
    expect(applyRules(input({ labelIds: ['INBOX', 'CATEGORY_SOCIAL'] }), none)?.rule).toBe(
      'gmail-category',
    );
  });

  it('checks receipts and shipping before newsletters, since stores send both with List-Unsubscribe', () => {
    const store = { listUnsubscribe: '<https://store.example.com/u>' };
    expect(applyRules(input({ ...store, subject: 'Your receipt from Acme' }), none)?.category).toBe(
      'receipts',
    );
    expect(applyRules(input({ ...store, subject: 'Your order has shipped' }), none)?.category).toBe(
      'orders',
    );
  });
});
