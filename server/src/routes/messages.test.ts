import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { UserError } from '../cli.js';
import { createDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { lazyGmail } from '../gmail/connection.js';
import { syncOnce } from '../sync/sync.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
const app = buildApp(db, { requireLogin: false, gmail: lazyGmail(async () => testGmailClient()) });
let mailbox: FakeMailbox;

beforeEach(async () => {
  await resetDb(db);
  mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
  await syncOnce(db, testGmailClient(), { now: () => NOW });
});
afterAll(async () => {
  await app.close();
  await close();
});

const list = (query = '') => app.inject({ method: 'GET', url: `/api/messages${query}` });
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
const idOf = async (subject: string) =>
  (await db.select().from(messages).where(eq(messages.subject, subject)))[0]!.id;

describe('GET /api/messages', () => {
  it('lists the inbox newest first, with counts by category', async () => {
    const body = (await list()).json();
    expect(body.messages).toHaveLength(mailbox.size);
    expect(body.messages[0]).toMatchObject({
      subject: 'Dinner Saturday?',
      fromName: 'Jordan Lee',
      unread: true,
      category: null,
      hasUnsubscribe: false,
    });
    expect(body.messages[0]).not.toHaveProperty('listUnsubscribe');
    expect(body.counts).toMatchObject({ newsletters: 6, security: 3, unsorted: 7 });
  });

  it('filters by category, including Unsorted', async () => {
    const security = (await list('?category=security')).json().messages;
    expect(security.map((m: { category: string }) => m.category)).toEqual([
      'security',
      'security',
      'security',
    ]);
    const unsorted = (await list('?category=unsorted')).json().messages;
    expect(unsorted.every((m: { category: string | null }) => m.category === null)).toBe(true);
    expect((await list('?category=made-up')).statusCode).toBe(400);
  });
});

describe('archiving', () => {
  it('archives in Gmail and takes the mail out of the inbox list, and Undo puts it back', async () => {
    const ids = [await idOf('Ends tonight: 30% off everything'), await idOf('Your weekly digest')];
    const archived = await post('/api/messages/archive', { ids });
    expect(archived.json()).toEqual({ archived: 2 });
    for (const id of ids) expect(mailbox.labels(id)).not.toContain('INBOX');
    expect((await list()).json().messages).toHaveLength(mailbox.size - 2);

    await post('/api/messages/unarchive', { ids });
    for (const id of ids) expect(mailbox.labels(id)).toContain('INBOX');
    expect((await list()).json().messages).toHaveLength(mailbox.size);
  });

  it('refuses bad IDs and empty or oversized selections', async () => {
    expect((await post('/api/messages/archive', { ids: [] })).statusCode).toBe(400);
    expect((await post('/api/messages/archive', { ids: ['../profile'] })).statusCode).toBe(400);
    const tooMany = Array.from({ length: 1001 }, (_, n) => `m${n}`);
    expect((await post('/api/messages/archive', { ids: tooMany })).statusCode).toBe(400);
  });
});

describe('changing a category by hand', () => {
  it('sets the category, or Unsorted, and remembers it was by hand', async () => {
    const id = await idOf('Staff PM role at Acme (remote)');
    expect(
      (await post('/api/messages/category', { ids: [id], category: 'recruiter' })).statusCode,
    ).toBe(200);
    expect((await db.select().from(messages).where(eq(messages.id, id)))[0]).toMatchObject({
      category: 'recruiter',
      categorySetBy: 'user',
    });
    await post('/api/messages/category', { ids: [id], category: null });
    expect((await db.select().from(messages).where(eq(messages.id, id)))[0]?.category).toBeNull();
    expect(
      (await post('/api/messages/category', { ids: [id], category: 'made-up' })).statusCode,
    ).toBe(400);
  });
});

describe('reading', () => {
  it('fetches the email live from Gmail, marks it read there, and isn’t cached', async () => {
    const id = await idOf('Acme Weekly: 5 ideas for a cozy winter');
    const response = await app.inject({ method: 'GET', url: `/api/messages/${id}` });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      subject: 'Acme Weekly: 5 ideas for a cozy winter',
      fromName: 'Acme Weekly',
      text: null,
      hasEmbeddedImages: false,
    });
    expect(response.json().html).toContain('tracker.example.com/pixel.gif');

    expect(mailbox.labels(id)).not.toContain('UNREAD');
    expect((await db.select().from(messages).where(eq(messages.id, id)))[0]?.unread).toBe(false);
    expect(mailbox.requests.some((r) => r.includes(`${id}?format=full`))).toBe(true);
  });

  it('doesn’t ask Gmail to mark an already-read email read', async () => {
    const id = await idOf('Receipt for your Acme order #10482');
    mailbox.requests.length = 0;
    await app.inject({ method: 'GET', url: `/api/messages/${id}` });
    expect(mailbox.requests.filter((r) => r.includes('batchModify'))).toEqual([]);
  });

  it('says so when the email is gone from Gmail', async () => {
    const id = await idOf('Dinner Saturday?');
    mailbox.remove(id);
    const response = await app.inject({ method: 'GET', url: `/api/messages/${id}` });
    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe('That email is no longer in Gmail.');
  });
});

describe('without a Gmail connection', () => {
  it('explains the problem and tries connecting again next time', async () => {
    let attempts = 0;
    const disconnected = buildApp(db, {
      requireLogin: false,
      gmail: lazyGmail(async () => {
        attempts += 1;
        throw new UserError('Email Triage isn’t signed in to Gmail.', 'NOT_SIGNED_IN');
      }),
    });
    const id = await idOf('Dinner Saturday?');
    const response = await disconnected.inject({
      method: 'POST',
      url: '/api/messages/archive',
      payload: { ids: [id] },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      code: 'NOT_SIGNED_IN',
      message: 'Email Triage isn’t signed in to Gmail.',
    });
    await disconnected.inject({
      method: 'POST',
      url: '/api/messages/archive',
      payload: { ids: [id] },
    });
    expect(attempts).toBe(2);
    expect(mailbox.labels(id)).toContain('INBOX');
    await disconnected.close();
  });
});
