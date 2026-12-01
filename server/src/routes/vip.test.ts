import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const app = buildApp(db, { requireLogin: false });

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
const list = async () => (await app.inject({ method: 'GET', url: '/api/vip-senders' })).json();

async function add(id: string, values: Partial<typeof messages.$inferInsert>) {
  await db.insert(messages).values({
    id,
    threadId: id,
    fromAddress: 'pat@acme.example',
    receivedAt: new Date('2026-11-20T12:00:00Z'),
    inInbox: true,
    unread: true,
    ...values,
  });
}
const category = async (id: string) =>
  (await db.select().from(messages).where(eq(messages.id, id)))[0]!.category;

describe('VIP senders', () => {
  it('starts empty', async () => {
    expect(await list()).toEqual({ vipSenders: [] });
  });

  it('moves the sender’s stored mail to Needs you, keeping anything placed by hand', async () => {
    await add('a', {});
    await add('b', { category: 'recruiter', categoryRule: null, categorySetBy: 'user' });
    await add('c', { fromAddress: 'sam@acme.example' });

    expect((await post('/api/vip-senders', { match: ' Pat@Acme.example ' })).json()).toEqual({
      moved: 1,
    });
    expect(await category('a')).toBe('needs_you');
    expect(await category('b')).toBe('recruiter');
    expect(await category('c')).toBeNull();
    expect((await list()).vipSenders).toEqual([
      expect.objectContaining({ match: 'pat@acme.example' }),
    ]);
  });

  it('accepts a whole domain, and adding it twice is harmless', async () => {
    await add('a', { fromAddress: 'sam@acme.example' });
    await post('/api/vip-senders', { match: '@acme.example' });
    expect((await post('/api/vip-senders', { match: '@acme.example' })).statusCode).toBe(200);
    expect(await category('a')).toBe('needs_you');
    expect((await list()).vipSenders).toHaveLength(1);
  });

  it.each(['acme', 'pat@', '@acme'])('refuses “%s”', async (match) => {
    const response = await post('/api/vip-senders', { match });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/email address, or a domain/);
  });

  it('puts mail back where the rules had it when a VIP is removed', async () => {
    await add('a', { subject: 'Your order has shipped' });
    await post('/api/vip-senders', { match: 'pat@acme.example' });
    expect(await category('a')).toBe('needs_you');
    expect((await post('/api/vip-senders/remove', { match: 'pat@acme.example' })).json()).toEqual({
      moved: 1,
    });
    expect(await category('a')).toBe('orders');
    expect(await list()).toEqual({ vipSenders: [] });
  });
});
