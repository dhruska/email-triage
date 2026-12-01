import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { messages, unsubscribeSenders } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { resetDb } from '../test/reset-db.js';
import { checkFollowUps } from './follow-up.js';
import { decide } from './queue.js';

const { db, close } = createDb(getTestDatabaseUrl());
const DAY = 24 * 60 * 60 * 1000;
const UNSUBSCRIBED = new Date('2026-11-01T12:00:00Z');
const at = (days: number) => new Date(UNSUBSCRIBED.getTime() + days * DAY);

beforeEach(() => resetDb(db));
afterAll(() => close());

let next = 0;
async function receive(fromAddress: string, receivedAt: Date) {
  next += 1;
  await db.insert(messages).values({
    id: `f${next}`,
    threadId: `f${next}`,
    fromAddress,
    receivedAt,
    inInbox: true,
    unread: true,
    listUnsubscribe: '<https://news.example.com/u>',
  });
}
const statuses = async () =>
  Object.fromEntries(
    (await db.select().from(unsubscribeSenders)).map((row) => [row.address, row.status]),
  );

describe('checkFollowUps', () => {
  it('marks a sender still sending more than 10 days after unsubscribing', async () => {
    await decide(db, 'news@acme.example', 'unsubscribed', UNSUBSCRIBED, { method: 'one-click' });
    await receive('News@Acme.example', at(12));
    expect(await checkFollowUps(db, at(13))).toEqual(['news@acme.example']);
    expect(await statuses()).toEqual({ 'news@acme.example': 'ignoring' });
  });

  it('allows mail already on its way in the first 10 days', async () => {
    await decide(db, 'news@acme.example', 'unsubscribed', UNSUBSCRIBED);
    await receive('news@acme.example', at(3));
    await receive('news@acme.example', at(9.9));
    expect(await checkFollowUps(db, at(20))).toEqual([]);
    expect(await statuses()).toEqual({ 'news@acme.example': 'unsubscribed' });
  });

  it('waits until the 10 days are up before deciding', async () => {
    await decide(db, 'news@acme.example', 'unsubscribed', UNSUBSCRIBED);
    expect(await checkFollowUps(db, at(5))).toEqual([]);
  });

  it('leaves kept and snoozed senders alone, and other senders’ mail doesn’t count', async () => {
    await decide(db, 'kept@acme.example', 'kept', UNSUBSCRIBED);
    await decide(db, 'news@acme.example', 'unsubscribed', UNSUBSCRIBED);
    await receive('kept@acme.example', at(15));
    await receive('other@acme.example', at(15));
    expect(await checkFollowUps(db, at(20))).toEqual([]);
  });
});
