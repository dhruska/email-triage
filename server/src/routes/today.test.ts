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
  it('puts alerted mail on the Priority strip with its reasons, and not under Needs you', async () => {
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
    expect(ids(result.needsYou)).toEqual([person]);
    expect(ids(result.alerts)).not.toContain(later);
    expect(ids(result.alerts)).not.toContain(code);
  });

  it('counts the bill window in the Mac’s time zone and the days set in Settings', async () => {
    const bill = await add({ category: 'bills', deadline: '2026-12-05' });
    expect(ids((await today()).alerts)).toEqual([]);
    await setAppSetting(db, 'billDueDays', 4);
    expect(ids((await today()).alerts)).toEqual([bill]);
  });

  it('drops an alert once it’s dismissed, and keeps the email in Needs you', async () => {
    const urgent = await add({ category: 'needs_you', priority: true });
    const response = await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: [urgent] },
    });
    expect(response.json()).toEqual({ dismissed: 1 });
    const result = await today();
    expect(result.alerts).toEqual([]);
    expect(ids(result.needsYou)).toEqual([urgent]);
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

  it('returns what the inbox shows for each email, never more', async () => {
    const id = await add({
      summary: 'A short summary.',
      listUnsubscribe: '<https://shop.example/u>',
    });
    const [message] = (await today()).suggested[0].messages;
    expect(message).toMatchObject({ id, summary: 'A short summary.', hasUnsubscribe: true });
    expect(message).not.toHaveProperty('listUnsubscribe');
    expect(message).not.toHaveProperty('alertDismissedAt');
  });

  it('is empty for an empty inbox', async () => {
    expect(await today()).toMatchObject({
      alerts: [],
      needsYou: [],
      suggested: [],
      spam: 0,
    });
  });
});

describe('dismissing alerts', () => {
  it('ignores mail that has left the inbox', async () => {
    const gone = await add({ inInbox: false, priority: true });
    const response = await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: [gone] },
    });
    expect(response.json()).toEqual({ dismissed: 0 });
    const [row] = await db.select().from(messages).where(eq(messages.id, gone));
    expect(row!.alertDismissedAt).toBeNull();
  });

  it('refuses a malformed request', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/alerts/dismiss',
      payload: { ids: ['../etc'] },
    });
    expect(response.statusCode).toBe(400);
  });
});
