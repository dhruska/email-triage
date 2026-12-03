import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { messages, senderRules, vipSenders } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { resetDb } from '../test/reset-db.js';
import { getSyncState, resortStoredMessages, setCategoryByHand, updateSyncState } from './store.js';
import { syncOnce } from './sync.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
let mailbox: FakeMailbox;

beforeEach(async () => {
  await resetDb(db);
  mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
});
afterAll(close);

const sync = () => syncOnce(db, testGmailClient(), { now: () => NOW, progressEvery: 5 });
const stored = () => db.select().from(messages);
const row = async (id: string) => (await db.select().from(messages).where(eq(messages.id, id)))[0];

describe('the first sync', () => {
  it('stores the headers of everything in the inbox, and where Gmail’s history is up to', async () => {
    const result = await sync();
    expect(result).toEqual({ kind: 'full', fetched: mailbox.inboxSize });

    const rows = await stored();
    expect(rows).toHaveLength(mailbox.inboxSize);
    const weekly = rows.find((r) => r.subject === 'Acme Weekly: 5 ideas for a cozy winter')!;
    expect(weekly).toMatchObject({
      fromName: 'Acme Weekly',
      fromAddress: 'newsletter@acmeweekly.example.com',
      inInbox: true,
      unread: true,
      precedence: 'bulk',
      listUnsubscribePost: 'List-Unsubscribe=One-Click',
    });
    expect(weekly.listUnsubscribe).toContain('https://acmeweekly.example.com/unsubscribe');
    expect(weekly.snippet).toContain('Five ideas for a cozy winter');

    const state = await getSyncState(db);
    expect(state).toMatchObject({
      account: 'you@example.com',
      fullSyncNeeded: false,
      backfillTotal: mailbox.inboxSize,
      backfillDone: mailbox.inboxSize,
    });
    expect(state.historyId).toMatch(/^\d+$/);
    expect(state.backfillFinishedAt).toEqual(NOW);
  });

  it('reads headers only, never message bodies', async () => {
    await sync();
    const gets = mailbox.requests.filter((r) => /^GET messages\/[^?]+/.test(r));
    expect(gets.length).toBe(mailbox.inboxSize);
    for (const get of gets) expect(get).toContain('format=metadata');
    expect(mailbox.requests.join('\n')).not.toMatch(/format=(full|raw)/);
  });

  it('skips mail that isn’t in the inbox', async () => {
    mailbox.deliver({
      from: 'you@example.com',
      subject: 'Sent by me',
      receivedAt: NOW,
      labels: ['SENT'],
    });
    await sync();
    expect((await stored()).map((r) => r.subject)).not.toContain('Sent by me');
  });

  it('picks up where it left off if it stopped partway', async () => {
    await sync();
    const all = await stored();
    await db.delete(messages).where(eq(messages.id, all[0]!.id));
    await updateSyncState(db, { fullSyncNeeded: true });
    mailbox.requests.length = 0;

    const result = await sync();
    expect(result).toEqual({ kind: 'full', fetched: 1 });
    expect(await stored()).toHaveLength(all.length);
  });
});

describe('later syncs', () => {
  it('fetch only what changed: new mail, archiving, reading and deleting in Gmail', async () => {
    await sync();
    const [first, second, third] = (await stored()).map((r) => r.id);
    mailbox.requests.length = 0;

    const newId = mailbox.deliver({
      from: 'Jordan Lee <jordan.lee@example.com>',
      subject: 'One more thing',
      receivedAt: NOW,
    });
    mailbox.changeLabels(first!, [], ['INBOX']);
    mailbox.changeLabels(second!, [], ['UNREAD']);
    mailbox.remove(third!);

    const result = await sync();
    expect(result).toEqual({ kind: 'changes', fetched: 4 });
    expect((await row(newId))?.subject).toBe('One more thing');
    expect((await row(first!))?.inInbox).toBe(false);
    expect((await row(second!))?.unread).toBe(false);
    expect(await row(third!)).toBeUndefined();

    // A history request, then one header fetch per changed message, and no inbox listing.
    expect(mailbox.requests.filter((r) => r.startsWith('GET history'))).toHaveLength(1);
    expect(mailbox.requests.filter((r) => r.startsWith('GET messages?'))).toHaveLength(0);
  });

  it('fall back to listing the inbox when Gmail no longer has the history', async () => {
    await sync();
    const [archived] = (await stored()).map((r) => r.id);
    mailbox.changeLabels(archived!, [], ['INBOX']);
    const newId = mailbox.deliver({
      from: 'Sam Rivera <sam.rivera@example.org>',
      subject: 'Missed during the gap',
      receivedAt: NOW,
    });
    mailbox.expireHistory();

    const result = await sync();
    expect(result).toEqual({ kind: 'full', fetched: 1 });
    expect((await row(archived!))?.inInbox).toBe(false);
    expect((await row(newId))?.subject).toBe('Missed during the gap');
    expect((await getSyncState(db)).fullSyncNeeded).toBe(false);
  });

  it('notice mail put back in the inbox in Gmail', async () => {
    await sync();
    const [id] = (await stored()).map((r) => r.id);
    mailbox.changeLabels(id!, [], ['INBOX']);
    await sync();
    mailbox.changeLabels(id!, ['INBOX'], []);
    await sync();
    expect((await row(id!))?.inInbox).toBe(true);
  });

  it('ride out a rate limit', async () => {
    await sync();
    mailbox.deliver({
      from: 'Jordan Lee <jordan.lee@example.com>',
      subject: 'After the limit',
      receivedAt: NOW,
    });
    mailbox.failNext(403, 'userRateLimitExceeded');
    mailbox.failNext(429, 'rateLimitExceeded', 1);
    expect((await sync()).kind).toBe('changes');
    expect((await stored()).map((r) => r.subject)).toContain('After the limit');
  });
});

describe('sorting during sync', () => {
  it('sorts mail by the rules as it’s stored, leaving the rest Unsorted', async () => {
    await sync();
    const bySubject = new Map((await stored()).map((r) => [r.subject, r]));
    expect(bySubject.get('Acme Weekly: 5 ideas for a cozy winter')).toMatchObject({
      category: 'newsletters',
      categoryRule: 'list-unsubscribe',
      categorySetBy: 'rule',
    });
    expect(bySubject.get('New sign-in to your Acme account')?.category).toBe('security');
    expect(bySubject.get('Dinner Saturday?')).toMatchObject({
      category: null,
      categorySetBy: null,
    });
  });

  it('uses the user’s VIP senders and sender rules from the database', async () => {
    await db.insert(vipSenders).values({ match: 'jordan.lee@example.com' });
    await db.insert(senderRules).values({ match: '@talent.example.com', category: 'recruiter' });
    await sync();
    const bySubject = new Map((await stored()).map((r) => [r.subject, r]));
    expect(bySubject.get('Dinner Saturday?')?.category).toBe('needs_you');
    expect(bySubject.get('Staff PM role at Acme (remote)')).toMatchObject({
      category: 'recruiter',
      categoryRule: 'sender-rule',
    });
  });

  it('keeps a category chosen by hand when Gmail changes the message, or rules change', async () => {
    await sync();
    const weekly = (await stored()).find((r) => r.subject.startsWith('Acme Weekly: 5'))!;
    await setCategoryByHand(db, [weekly.id], 'fyi');

    mailbox.changeLabels(weekly.id, [], ['UNREAD']);
    await sync();
    await resortStoredMessages(db);
    expect(await row(weekly.id)).toMatchObject({
      category: 'fyi',
      categoryRule: null,
      categorySetBy: 'user',
      unread: false,
    });
  });

  it('sorts stored mail again when the user adds a rule', async () => {
    await sync();
    await db
      .insert(senderRules)
      .values({ match: 'office@maple-school.example.org', category: 'needs_you' });
    expect(await resortStoredMessages(db)).toBe(1);
    const trip = (await stored()).find((r) => r.subject === 'Field trip form due Friday');
    expect(trip?.category).toBe('needs_you');
    expect(await resortStoredMessages(db)).toBe(0);
  });
});
