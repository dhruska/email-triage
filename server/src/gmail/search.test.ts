import { beforeEach, describe, expect, it } from 'vitest';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';

let mailbox: FakeMailbox;

beforeEach(() => {
  mailbox = new FakeMailbox();
  useFakeMailbox(mailbox);
});

const deliver = (subject: string, labels: string[], day: number, text = 'About the roof.') =>
  mailbox.deliver({
    from: 'Hale Roofing <office@roofing.example>',
    subject,
    labels,
    receivedAt: new Date(Date.UTC(2026, 3, day)),
    text,
  });

describe('searching Gmail', () => {
  it('finds archived mail as well as the inbox, newest first, with headers and snippets', async () => {
    deliver('Roof estimate', [], 2, 'The quote for the new roof is $14,200.');
    deliver('Roof follow-up', ['INBOX'], 9);
    deliver('Gutters', ['INBOX'], 5, 'Gutter cleaning in May.');

    const found = await testGmailClient().search('roof');
    expect(found.map((m) => m.subject)).toEqual(['Roof follow-up', 'Roof estimate']);
    expect(found[1]).toMatchObject({
      fromName: 'Hale Roofing',
      fromAddress: 'office@roofing.example',
      snippet: 'The quote for the new roof is $14,200.',
    });
  });

  it('leaves out Spam, Trash and drafts', async () => {
    deliver('Roof estimate', [], 2);
    deliver('Roof deals!!!', ['SPAM'], 3);
    deliver('Old roof note', ['TRASH'], 4);
    deliver('Re: Roof estimate', ['DRAFT'], 5);

    const found = await testGmailClient().search('roof');
    expect(found.map((m) => m.subject)).toEqual(['Roof estimate']);
  });

  it('returns at most 20 results, and fetches only headers, never whole emails', async () => {
    for (let day = 1; day <= 25; day++) deliver(`Roof update ${day}`, [], day);
    mailbox.requests.length = 0;

    const found = await testGmailClient().search('roof', 50);
    expect(found).toHaveLength(20);
    expect(found[0]!.subject).toBe('Roof update 25');
    expect(mailbox.requests[0]).toMatch(/^GET messages\?.*maxResults=20/);
    expect(mailbox.requests.slice(1).every((r) => r.includes('format=metadata'))).toBe(true);
  });

  it('refuses an empty or very long query', async () => {
    await expect(testGmailClient().search('  ')).rejects.toThrow(/needs a query/);
    await expect(testGmailClient().search('roof '.repeat(200))).rejects.toThrow(/at most 500/);
  });
});
