import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { messages, vipSenders } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { lazyGmail } from '../gmail/connection.js';
import { syncOnce } from '../sync/sync.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { resetDb } from '../test/reset-db.js';
import { OneClickError } from '../unsubscribe/one-click.js';
import { buildQueue, decide } from '../unsubscribe/queue.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

/** One-click requests the routes made; nothing goes to the internet. */
let sent: string[] = [];
let failWith: OneClickError | null = null;
const app = buildApp(db, {
  requireLogin: false,
  gmail: lazyGmail(async () => testGmailClient()),
  unsubscribe: {
    now: () => NOW,
    oneClick: async (link) => {
      if (failWith) throw failWith;
      sent.push(link);
    },
  },
});
let mailbox: FakeMailbox;

beforeEach(async () => {
  await resetDb(db);
  sent = [];
  failWith = null;
  mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
  await syncOnce(db, testGmailClient(), { now: () => NOW });
});
afterAll(async () => {
  await app.close();
  await close();
});

const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
const queue = async () => (await app.inject({ method: 'GET', url: '/api/unsubscribe' })).json();
const addresses = (list: Array<{ address: string }>) => list.map((sender) => sender.address);
const idsFrom = async (address: string) =>
  (await db.select().from(messages).where(eq(messages.fromAddress, address))).map((m) => m.id);

const WEEKLY = 'newsletter@acmeweekly.example.com';
const DEALS = 'deals@store.example.com';
const NEIGHBORS = 'news@neighbors.example.com';
const GADGETS = 'news@gadgethub.example.com';

describe('the queue', () => {
  it('lists senders with two or more emails offering an unsubscribe, most unread first', async () => {
    const result = await queue();
    expect(addresses(result.queue).sort()).toEqual([DEALS, GADGETS, NEIGHBORS, WEEKLY].sort());
    const unread = result.queue.map((sender: { unread: number }) => sender.unread);
    expect(unread).toEqual([...unread].sort((a, b) => b - a));
    expect(result.queue.find((s: { address: string }) => s.address === WEEKLY)).toMatchObject({
      name: 'Acme Weekly',
      total: 2,
      offers: { oneClick: true, link: true, mailto: true },
    });
    expect(result.queue.find((s: { address: string }) => s.address === NEIGHBORS)).toMatchObject({
      offers: { oneClick: false, link: false, mailto: true },
    });
    // Senders with one email, and anyone without an unsubscribe header, aren't listed.
    expect(addresses(result.queue)).not.toContain('hello@trailclub.example.com');
    expect(addresses(result.queue)).not.toContain('jordan.lee@example.com');
  });

  it('lists only senders with mail in the inbox, counting the 90 days for ranking', async () => {
    const [first, ...rest] = await idsFrom(WEEKLY);
    await db.update(messages).set({ inInbox: false }).where(inArray(messages.id, rest));
    expect(
      (await queue()).queue.find((s: { address: string }) => s.address === WEEKLY),
    ).toMatchObject({
      total: rest.length + 1,
      inInbox: 1,
    });

    await db.update(messages).set({ inInbox: false }).where(eq(messages.id, first!));
    expect(addresses((await queue()).queue)).not.toContain(WEEKLY);
  });

  it('counts all of a sender’s inbox mail as what Archive would clear', async () => {
    const before = (await queue()).queue.find((s: { address: string }) => s.address === WEEKLY);
    // An old email without an unsubscribe header doesn't count toward the queue, but Archive
    // still clears it.
    await db.insert(messages).values({
      id: 'weekly-receipt',
      threadId: 'weekly-receipt',
      fromAddress: WEEKLY,
      subject: 'Your Acme Weekly receipt',
      receivedAt: new Date('2025-01-01'),
      inInbox: true,
      unread: false,
    });
    const after = (await queue()).queue.find((s: { address: string }) => s.address === WEEKLY);
    expect(after).toMatchObject({ total: before.total, inInbox: before.inInbox + 1 });

    const response = await post('/api/unsubscribe/archive', { address: WEEKLY });
    expect(response.json().archived).toHaveLength(after.inInbox);
  });

  it('never shows the unsubscribe links themselves', async () => {
    expect(JSON.stringify(await queue())).not.toContain('https://');
  });

  it('counts only the last 90 days', async () => {
    await db
      .update(messages)
      .set({ receivedAt: new Date(NOW.getTime() - 91 * DAY) })
      .where(eq(messages.subject, 'Gadget Hub picks of the week'));
    expect(addresses((await queue()).queue)).not.toContain(GADGETS);
  });

  it('leaves out VIP senders and anyone with mail sorted as spam', async () => {
    await db.insert(vipSenders).values({ match: '@neighbors.example.com' });
    await db
      .update(messages)
      .set({ category: 'spam' })
      .where(eq(messages.subject, 'Flash sale: two days only'));
    const listed = addresses((await queue()).queue);
    expect(listed).not.toContain(NEIGHBORS);
    expect(listed).not.toContain(DEALS);
  });
});

describe('unsubscribing', () => {
  it('one-clicks a verified sender and archives their inbox mail', async () => {
    const ids = await idsFrom(WEEKLY);
    const response = await post('/api/unsubscribe', {
      address: 'Newsletter@AcmeWeekly.example.com',
    });

    expect(response.json()).toEqual({
      status: 'unsubscribed',
      method: 'one-click',
      archived: expect.arrayContaining(ids),
    });
    expect(sent).toEqual(['https://acmeweekly.example.com/unsubscribe?u=made-up']);
    // The headers were read live from Gmail just before.
    expect(mailbox.requests.some((r) => r.includes('metadataHeaders=Authentication-Results'))).toBe(
      true,
    );
    for (const id of ids) expect(mailbox.labels(id)).not.toContain('INBOX');

    const result = await queue();
    expect(addresses(result.queue)).not.toContain(WEEKLY);
    expect(result.decided).toEqual([
      expect.objectContaining({ address: WEEKLY, status: 'unsubscribed', method: 'one-click' }),
    ]);
  });

  it('shows the link instead when Gmail can’t confirm the email is from the sender', async () => {
    const response = await post('/api/unsubscribe', { address: DEALS });
    expect(response.json()).toEqual({
      status: 'manual',
      reason: expect.stringMatching(/couldn’t confirm this email came from the sender/),
      blockedHost: null,
      link: 'https://deals.example.com/unsubscribe?u=made-up',
      mailto: { address: 'unsubscribe@deals.example.com', subject: 'Unsubscribe', body: '' },
    });
    expect(sent).toEqual([]);
    for (const id of await idsFrom(DEALS)) expect(mailbox.labels(id)).toContain('INBOX');
    expect(addresses((await queue()).queue)).toContain(DEALS);
  });

  it('shows the link with the reason when the one-click request fails', async () => {
    failWith = new OneClickError(
      'The unsubscribe website answered with an error (500).',
      'rejected',
    );
    const response = await post('/api/unsubscribe', { address: WEEKLY });
    expect(response.json()).toMatchObject({
      status: 'manual',
      reason: 'The unsubscribe website answered with an error (500).',
      link: 'https://acmeweekly.example.com/unsubscribe?u=made-up',
    });
    expect((await queue()).decided).toEqual([]);
  });

  it('names the website a DNS filter blocked, and leaves the sender in the queue', async () => {
    failWith = new OneClickError(
      'The DNS filter blocked acmeweekly.example.com.',
      'dns-blocked',
      'acmeweekly.example.com',
    );
    const response = await post('/api/unsubscribe', { address: WEEKLY });
    expect(response.json()).toMatchObject({
      status: 'manual',
      reason: 'The DNS filter blocked acmeweekly.example.com.',
      blockedHost: 'acmeweekly.example.com',
      link: 'https://acmeweekly.example.com/unsubscribe?u=made-up',
    });
    expect(addresses((await queue()).queue)).toContain(WEEKLY);
  });

  it('gives the mailto address for the user to send, then archives when they say it’s done', async () => {
    expect((await post('/api/unsubscribe', { address: NEIGHBORS })).json()).toEqual({
      status: 'manual',
      reason: null,
      blockedHost: null,
      link: null,
      mailto: { address: 'leave@neighbors.example.com', subject: 'Unsubscribe', body: '' },
    });
    const ids = await idsFrom(NEIGHBORS);
    const done = await post('/api/unsubscribe/done', { address: NEIGHBORS, method: 'mailto' });
    expect(done.json()).toEqual({
      status: 'unsubscribed',
      method: 'mailto',
      archived: expect.arrayContaining(ids),
    });
    for (const id of ids) expect(mailbox.labels(id)).not.toContain('INBOX');
    // The app never sends mail.
    expect(mailbox.requests.some((r) => /send|drafts/.test(r))).toBe(false);
  });

  it('says when it has no recent mail from the sender', async () => {
    const response = await post('/api/unsubscribe', { address: 'nobody@example.com' });
    expect(response.statusCode).toBe(404);
  });
});

describe('archiving without unsubscribing', () => {
  it('archives the sender’s inbox mail, which takes them off the queue', async () => {
    const ids = await idsFrom(WEEKLY);
    const before = (await queue()).queue.find((s: { address: string }) => s.address === WEEKLY);
    expect(before.inInbox).toBe(ids.length);

    const response = await post('/api/unsubscribe/archive', { address: WEEKLY });
    expect(response.json()).toEqual({ archived: expect.arrayContaining(ids) });
    for (const id of ids) expect(mailbox.labels(id)).not.toContain('INBOX');
    expect(sent).toEqual([]);

    const after = await queue();
    expect(addresses(after.queue)).not.toContain(WEEKLY);
    expect(after.decided).toEqual([]);
  });

  it('says when it has no recent mail from the sender', async () => {
    const response = await post('/api/unsubscribe/archive', { address: 'nobody@example.com' });
    expect(response.statusCode).toBe(404);
  });
});

describe('keep, snooze and undo', () => {
  it('keeps a sender out of the queue for good', async () => {
    await post('/api/unsubscribe/keep', { address: GADGETS });
    const result = await queue();
    expect(addresses(result.queue)).not.toContain(GADGETS);
    expect(result.decided).toEqual([expect.objectContaining({ address: GADGETS, status: 'kept' })]);
  });

  it('snoozes a sender for 30 days, then brings it back', async () => {
    const response = await post('/api/unsubscribe/snooze', { address: GADGETS });
    expect(response.json().snoozedUntil).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString());
    expect(addresses((await queue()).queue)).not.toContain(GADGETS);

    const later = await buildQueue(db, new Date(NOW.getTime() + 31 * DAY));
    expect(later.decided).toEqual([]);
    // 31 days on, the seeded mail is still inside 90 days, so the sender is back.
    expect(addresses(later.queue)).toContain(GADGETS);
  });

  it('puts a sender back in the queue', async () => {
    await post('/api/unsubscribe/keep', { address: GADGETS });
    await post('/api/unsubscribe/undo', { address: GADGETS });
    const result = await queue();
    expect(addresses(result.queue)).toContain(GADGETS);
    expect(result.decided).toEqual([]);
  });

  it('lists senders still sending after unsubscribing', async () => {
    await decide(db, WEEKLY, 'ignoring', NOW, { method: 'one-click' });
    const result = await queue();
    expect(result.stillSending).toEqual([
      expect.objectContaining({ address: WEEKLY, status: 'ignoring', name: 'Acme Weekly' }),
    ]);
    expect(addresses(result.queue)).not.toContain(WEEKLY);
  });
});
