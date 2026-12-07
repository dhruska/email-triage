import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { messages, vipSenders } from '../db/schema.js';
import { decide } from '../unsubscribe/queue.js';
import { getTestDatabaseUrl } from '../env.js';
import { setAppSetting } from '../settings.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
// 10:00 on 1 December in New York.
const NOW = new Date('2026-12-01T15:00:00Z');
const app = buildApp(db, {
  requireLogin: false,
  today: { now: () => NOW, timeZone: 'America/New_York' },
});

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

let next = 0;
async function add(values: Partial<typeof messages.$inferInsert> = {}) {
  next += 1;
  const id = values.id ?? `m${next}`;
  await db.insert(messages).values({
    id,
    threadId: `t${next}`,
    fromAddress: 'news@shop.example',
    subject: `Email ${next}`,
    // Each email a minute after the last, so newest-first order is predictable.
    receivedAt: new Date(Date.UTC(2026, 10, 20, 12, next)),
    inInbox: true,
    unread: true,
    category: 'fyi',
    ...values,
  });
  return id;
}

const today = async () => (await app.inject({ method: 'GET', url: '/api/today' })).json();
const ids = (list: Array<{ id: string }>) => list.map((message) => message.id);

describe('the Today page', () => {
  it('puts alerted mail on the Priority strip with its reasons', async () => {
    await db.insert(vipSenders).values({ match: 'pat@acme.example' });
    const vip = await add({ fromAddress: 'pat@acme.example', category: 'needs_you' });
    const person = await add({ fromAddress: 'sam@acme.example', category: 'needs_you' });
    const bill = await add({ category: 'bills', deadline: '2026-12-03' });
    const later = await add({ category: 'bills', deadline: '2026-12-20' });
    const signIn = await add({ category: 'security', subject: 'New sign-in to your account' });
    const code = await add({ category: 'security', subject: 'Your verification code' });

    const result = await today();
    expect(result.alerts.map((a: { id: string; reasons: string[] }) => [a.id, a.reasons])).toEqual([
      [signIn, ['security']],
      [bill, ['bill-due']],
      [vip, ['vip']],
    ]);
    expect(ids(result.alerts)).not.toContain(person);
    expect(ids(result.alerts)).not.toContain(later);
    expect(ids(result.alerts)).not.toContain(code);
  });

  it('counts the bill window in the Mac’s time zone and the days set in Settings', async () => {
    const bill = await add({ category: 'bills', deadline: '2026-12-05' });
    expect(ids((await today()).alerts)).toEqual([]);
    await setAppSetting(db, 'billDueDays', 4);
    expect(ids((await today()).alerts)).toEqual([bill]);
  });

  it('gives each alert its conversation’s emails still in the inbox, to archive together', async () => {
    const earlier = await add({ category: 'needs_you', threadId: 'shared' });
    await add({ category: 'needs_you', threadId: 'shared', inInbox: false });
    const urgent = await add({ category: 'needs_you', threadId: 'shared', priority: true });
    const [alert] = (await today()).alerts;
    expect(alert).toMatchObject({ id: urgent });
    expect([...alert.conversationIds].sort()).toEqual([earlier, urgent].sort());
  });

  describe('recruiter matches', () => {
    const details = (overrides: Record<string, unknown>) => ({
      recruiter: {
        company: 'Acme',
        role: 'Director of Data Platform',
        level: null,
        pay: null,
        location: null,
        remote: null,
        ...overrides,
      },
    });
    const pay = { min: null, max: 180_000, currency: 'USD', period: 'year' };

    beforeEach(async () => {
      await setAppSetting(db, 'recruiterMinPay', 150_000);
      await setAppSetting(db, 'recruiterLocations', ['Denver']);
      await setAppSetting(db, 'recruiterRemoteOk', true);
    });

    it('matches on the whole conversation: pay in the first email, remote in a follow-up', async () => {
      await add({ category: 'recruiter', threadId: 'role', extracted: details({ pay }) });
      const followUp = await add({
        category: 'recruiter',
        threadId: 'role',
        extracted: details({ remote: true }),
      });
      const result = await today();
      expect(
        result.alerts.map((a: { id: string; reasons: string[] }) => [a.id, a.reasons]),
      ).toEqual([[followUp, ['recruiter-match']]]);
    });

    it('uses an earlier email’s details even after it’s archived', async () => {
      await add({
        category: 'recruiter',
        threadId: 'role',
        inInbox: false,
        extracted: details({ pay }),
      });
      const followUp = await add({
        category: 'recruiter',
        threadId: 'role',
        extracted: details({ remote: true }),
      });
      expect(ids((await today()).alerts)).toEqual([followUp]);
    });

    it('alerts once per conversation, on its newest email', async () => {
      const match = details({ pay, remote: true });
      await add({ category: 'recruiter', threadId: 'role', extracted: match });
      const newest = await add({ category: 'recruiter', threadId: 'role', extracted: match });
      expect(ids((await today()).alerts)).toEqual([newest]);
    });

    it('matches a conversation where only the first email gives the pay', async () => {
      // Pay in the first email only, then follow-ups without it.
      await add({
        category: 'recruiter',
        threadId: 'role',
        extracted: details({
          pay: { ...pay, min: 180_000 },
          remote: true,
          location: 'United States (remote or hybrid)',
        }),
      });
      await add({ category: 'recruiter', threadId: 'role', extracted: details({}) });
      const newest = await add({
        category: 'recruiter',
        threadId: 'role',
        extracted: details({ remote: true, location: 'United States (Austin hybrid)' }),
      });
      expect(ids((await today()).alerts)).toEqual([newest]);
    });

    it('doesn’t match a conversation that never says where the job is', async () => {
      await add({ category: 'recruiter', threadId: 'role', extracted: details({ pay }) });
      await add({ category: 'recruiter', threadId: 'role', extracted: details({}) });
      expect((await today()).alerts).toEqual([]);
    });
  });

  it('counts Needs you conversations in the inbox, alerted or not, as the Inbox does', async () => {
    await db.insert(vipSenders).values({ match: 'pat@acme.example' });
    await add({ category: 'needs_you', fromAddress: 'pat@acme.example' });
    await add({ category: 'needs_you', threadId: 'chat' });
    await add({ category: 'needs_you', threadId: 'chat' });
    await add({ category: 'needs_you', inInbox: false });
    await add({ category: 'fyi' });
    expect((await today()).needsYou).toBe(2);
  });

  it('clears an alert and keeps the email in the inbox, and Undo brings it back', async () => {
    const urgent = await add({ category: 'needs_you', priority: true });
    const cleared = await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: [urgent] },
    });
    expect(cleared.json()).toEqual({ dismissed: 1 });
    const result = await today();
    expect(result.alerts).toEqual([]);
    const [row] = await db.select().from(messages).where(eq(messages.id, urgent));
    expect(row!.inInbox).toBe(true);

    const restored = await app.inject({
      method: 'POST',
      url: '/api/alerts/restore',
      payload: { ids: [urgent] },
    });
    expect(restored.json()).toEqual({ restored: 1 });
    expect(ids((await today()).alerts)).toEqual([urgent]);
  });

  it('alerts again for a new email in a conversation whose alert was cleared', async () => {
    const first = await add({ category: 'needs_you', threadId: 'chat', priority: true });
    await app.inject({ method: 'POST', url: '/api/alerts/dismiss', payload: { ids: [first] } });
    const reply = await add({ category: 'needs_you', threadId: 'chat', priority: true });
    expect(ids((await today()).alerts)).toEqual([reply]);
  });

  it('won’t clear the alert of mail that has left the inbox, or take a malformed request', async () => {
    const gone = await add({ inInbox: false, priority: true });
    const response = await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: [gone] },
    });
    expect(response.json()).toEqual({ dismissed: 0 });
    const bad = await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: ['../etc'] },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('leaves out alerts that are turned off', async () => {
    await add({ category: 'needs_you', priority: true });
    await setAppSetting(db, 'alertPriority', false);
    expect((await today()).alerts).toEqual([]);
  });

  it('suggests clearing bulk and automated mail, grouped by category, newest first', async () => {
    const older = await add({ category: 'newsletters', receivedAt: new Date('2026-10-01') });
    const newer = await add({ category: 'newsletters', receivedAt: new Date('2026-11-01') });
    const order = await add({ category: 'orders' });
    const fyi = await add({ category: 'fyi' });
    const recruiter = await add({ category: 'recruiter' });
    const receipt = await add({ category: 'receipts' });
    await add({ category: 'needs_you' });
    await add({ category: 'bills' });
    await add({ category: 'security', subject: 'Your code' });
    await add({ category: null });
    await add({ category: 'spam' });
    await add({ category: 'spam' });

    const result = await today();
    expect(
      result.suggested.map((group: { category: string; messages: Array<{ id: string }> }) => [
        group.category,
        ids(group.messages),
      ]),
    ).toEqual([
      ['newsletters', [newer, older]],
      ['orders', [order]],
      ['receipts', [receipt]],
      ['fyi', [fyi]],
      ['recruiter', [recruiter]],
    ]);
    expect(result.spam).toBe(2);
  });

  it('groups mail from senders you unsubscribed from first, whatever its category', async () => {
    const letter = await add({ fromAddress: 'News@Gone.example', category: 'newsletters' });
    const person = await add({ fromAddress: 'news@gone.example', category: 'needs_you' });
    const other = await add({ category: 'newsletters' });
    await decide(db, 'news@gone.example', 'unsubscribed', NOW, { method: 'one-click' });

    const result = await today();
    expect(
      result.suggested.map((group: { category: string; messages: Array<{ id: string }> }) => [
        group.category,
        ids(group.messages),
      ]),
    ).toEqual([
      ['unsubscribed', [person, letter]],
      ['newsletters', [other]],
    ]);
  });

  it('doesn’t suggest clearing mail that still matters', async () => {
    await db.insert(vipSenders).values({ match: '@acme.example' });
    await add({ category: 'newsletters', fromAddress: 'news@acme.example' });
    await add({ category: 'fyi', priority: true });
    await add({ category: 'orders', deadline: '2026-12-01' });
    const passed = await add({ category: 'orders', deadline: '2026-11-30' });
    await add({ category: 'newsletters', inInbox: false });

    const groups = (await today()).suggested;
    expect(
      groups.flatMap((group: { messages: Array<{ id: string }> }) => ids(group.messages)),
    ).toEqual([passed]);
  });

  it('suggests clearing mail the model marked priority once you’ve cleared its alert', async () => {
    const pitch = await add({ category: 'recruiter', priority: true });
    const due = await add({ category: 'recruiter', priority: true, deadline: '2026-12-10' });
    const inBatch = async () =>
      ids(
        (await today()).suggested.flatMap(
          (group: { messages: Array<{ id: string }> }) => group.messages,
        ),
      );
    expect(await inBatch()).toEqual([]);

    await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: [pitch, due] },
    });
    // A deadline that hasn't passed still keeps an email out of the batch.
    expect(await inBatch()).toEqual([pitch]);
  });

  it('never suggests clearing kept mail, until a new email arrives in the conversation', async () => {
    const proposal = await add({ category: 'fyi', threadId: 'quote' });
    const inBatch = async () =>
      ids(
        (await today()).suggested.flatMap(
          (group: { messages: Array<{ id: string }> }) => group.messages,
        ),
      );
    expect(await inBatch()).toEqual([proposal]);

    await app.inject({ method: 'POST', url: '/api/messages/keep', payload: { ids: [proposal] } });
    expect(await inBatch()).toEqual([]);

    const followUp = await add({ category: 'fyi', threadId: 'quote' });
    expect(await inBatch()).toEqual([followUp]);
  });

  it('returns what the inbox shows for each email, never more', async () => {
    const id = await add({
      summary: 'A short summary.',
      listUnsubscribe: '<https://shop.example/u>',
    });
    const [message] = (await today()).suggested[0].messages;
    expect(message).toMatchObject({ id, summary: 'A short summary.', hasUnsubscribe: true });
    expect(message).not.toHaveProperty('listUnsubscribe');
  });

  it('is empty for an empty inbox', async () => {
    expect(await today()).toMatchObject({
      alerts: [],
      needsYou: 0,
      suggested: [],
      spam: 0,
    });
  });
});
