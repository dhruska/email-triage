import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Category } from '../categories.js';
import { saveClassification } from '../classify/store.js';
import { createDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import type { MessageHeaders } from '../gmail/api.js';
import type { Classification } from '../model/classification.js';
import { resetDb } from '../test/reset-db.js';
import {
  NO_SORT_SETTINGS,
  resortStoredMessages,
  saveMessage,
  setCategoryByHand,
  type SortSettings,
} from './store.js';

/*
 * Every email in a conversation is in the same category. These use made-up mail from Acme.
 */

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
const HOUR = 60 * 60 * 1000;

beforeEach(() => resetDb(db));
afterAll(close);

function email(
  id: string,
  subject: string,
  hoursAgo: number,
  extra: Partial<MessageHeaders> = {},
): MessageHeaders {
  return {
    id,
    threadId: 'thread-1',
    labelIds: ['INBOX', 'UNREAD'],
    receivedAt: new Date(NOW.getTime() - hoursAgo * HOUR),
    snippet: '',
    fromName: 'Acme Store',
    fromAddress: 'orders@store.example.com',
    toHeader: 'you@example.com',
    subject,
    listUnsubscribe: null,
    listUnsubscribePost: null,
    listId: null,
    precedence: null,
    autoSubmitted: null,
    ...extra,
  };
}

const opinion = (category: Category, confidence: number): Classification => ({
  category,
  confidence,
  summary: 'A made-up summary.',
  flags: { priority: false, deadline: null, amount: null },
  recruiter: null,
});

const save = (headers: MessageHeaders, sort: SortSettings = NO_SORT_SETTINGS) =>
  saveMessage(db, headers, NOW, sort);
const classify = (id: string, result: Classification, sort: SortSettings = NO_SORT_SETTINGS) =>
  saveClassification(db, id, result, 'made-up-model', sort, NOW);

async function categories() {
  const rows = await db
    .select({ id: messages.id, category: messages.category, setBy: messages.categorySetBy })
    .from(messages)
    .orderBy(messages.receivedAt);
  return Object.fromEntries(rows.map((row) => [row.id, row.category]));
}

describe('one category per conversation', () => {
  it('follows the newest email the model has sorted, for the whole conversation', async () => {
    await save(email('a', 'Your Acme order has shipped', 5));
    await classify('a', opinion('orders', 0.9));
    await save(email('b', 'Your payment didn’t go through', 1));
    expect(await categories()).toEqual({ a: 'orders', b: 'orders' });

    await classify('b', opinion('needs_you', 0.9));
    expect(await categories()).toEqual({ a: 'needs_you', b: 'needs_you' });
  });

  it('isn’t moved by a reply the model wasn’t sure about', async () => {
    await save(email('a', 'Your Acme order has shipped', 5));
    await classify('a', opinion('orders', 0.9));
    await save(email('b', 'Quick question', 1, { fromName: 'Sam', fromAddress: 's@example.com' }));
    await classify('b', opinion('needs_you', 0.4));
    expect(await categories()).toEqual({ a: 'orders', b: 'orders' });
  });

  it('moves at once for your own rules, such as a VIP replying', async () => {
    const sort = { ...NO_SORT_SETTINGS, vipSenders: ['riley@talent.example.com'] };
    await save(email('a', 'Your Acme order has shipped', 5), sort);
    await classify('a', opinion('orders', 0.9), sort);
    // Still waiting for the model, but the VIP rule decides by itself.
    await save(
      email('b', 'Re: your order', 1, {
        fromName: 'Riley',
        fromAddress: 'riley@talent.example.com',
      }),
      sort,
    );
    expect(await categories()).toEqual({ a: 'needs_you', b: 'needs_you' });
  });

  it('keeps a conversation you moved together, replies included', async () => {
    await save(email('a', 'Your Acme order has shipped', 5));
    await save(email('b', 'Out for delivery', 3));
    await setCategoryByHand(db, ['b'], 'receipts');
    expect(await categories()).toEqual({ a: 'receipts', b: 'receipts' });

    await save(email('c', 'Delivered', 1));
    await classify('c', opinion('orders', 0.99));
    expect(await categories()).toEqual({ a: 'receipts', b: 'receipts', c: 'receipts' });
    const [reply] = await db.select().from(messages).where(eq(messages.id, 'c'));
    expect(reply?.categorySetBy).toBe('user');
  });

  it('moves the conversation’s archived emails too', async () => {
    await save(email('a', 'Your Acme order has shipped', 5, { labelIds: [] }));
    await save(email('b', 'Out for delivery', 1));
    await setCategoryByHand(db, ['b'], 'fyi');
    expect(await categories()).toEqual({ a: 'fyi', b: 'fyi' });
  });

  it('leaves other conversations alone', async () => {
    await save(email('a', 'Your Acme order has shipped', 5));
    await save(email('b', 'Your Acme receipt', 1, { threadId: 'thread-2' }));
    await setCategoryByHand(db, ['a'], 'fyi');
    expect(await categories()).toEqual({ a: 'fyi', b: 'receipts' });
  });

  it('brings split conversations back together when sorting again', async () => {
    await save(email('a', 'Your Acme order has shipped', 5));
    await save(email('b', 'Your Acme receipt', 1));
    // As mail sorted before conversations shared a category might be.
    await db
      .update(messages)
      .set({ category: 'fyi', categoryRule: 'automated', categorySetBy: 'rule' })
      .where(eq(messages.id, 'a'));
    expect(await resortStoredMessages(db)).toBe(1);
    expect(await categories()).toEqual({ a: 'receipts', b: 'receipts' });
  });
});
