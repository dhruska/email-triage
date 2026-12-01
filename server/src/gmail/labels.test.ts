import { beforeEach, describe, expect, it } from 'vitest';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { CHANGEABLE_LABELS } from './api.js';

let mailbox: FakeMailbox;
let ids: string[];

beforeEach(() => {
  mailbox = new FakeMailbox();
  ids = [1, 2, 3].map((n) =>
    mailbox.deliver({ from: 'news@example.com', subject: `Issue ${n}`, receivedAt: new Date(n) }),
  );
  useFakeMailbox(mailbox);
});

describe('changing labels', () => {
  it('archives by removing INBOX, and undoes it by putting INBOX back', async () => {
    const gmail = testGmailClient();
    await gmail.archive(ids.slice(0, 2));
    expect(mailbox.labels(ids[0]!)).toEqual(['UNREAD']);
    expect(mailbox.labels(ids[2]!)).toEqual(['INBOX', 'UNREAD']);

    await gmail.unarchive([ids[0]!]);
    expect(mailbox.labels(ids[0]!)).toEqual(['INBOX', 'UNREAD']);
  });

  it('marks mail read by removing UNREAD', async () => {
    await testGmailClient().markRead([ids[1]!]);
    expect(mailbox.labels(ids[1]!)).toEqual(['INBOX']);
  });

  it('changes one message with the cheaper single-message call', async () => {
    mailbox.requests.length = 0;
    await testGmailClient().archive([ids[0]!]);
    expect(mailbox.requests).toEqual([`POST messages/${ids[0]}/modify`]);
  });

  it('archives large selections in batches of 1,000, Gmail’s limit', async () => {
    const many = Array.from({ length: 2500 }, (_, n) =>
      mailbox.deliver({ from: 'news@example.com', subject: `Bulk ${n}`, receivedAt: new Date(n) }),
    );
    mailbox.requests.length = 0;
    await testGmailClient().archive(many);
    expect(mailbox.requests.filter((r) => r.startsWith('POST messages/batchModify'))).toHaveLength(
      3,
    );
  });

  it('can only ever change INBOX and UNREAD, never TRASH or SPAM', () => {
    expect([...CHANGEABLE_LABELS].sort()).toEqual(['INBOX', 'UNREAD']);
  });
});
