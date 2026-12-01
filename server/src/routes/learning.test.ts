import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { learnedExamples, messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { setCategoryByHand } from '../sync/store.js';
import { syncOnce } from '../sync/sync.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
const app = buildApp(db, { requireLogin: false });

beforeEach(async () => {
  await resetDb(db);
  const mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
  await syncOnce(db, testGmailClient(), { now: () => NOW });
});
afterAll(async () => {
  await app.close();
  await close();
});

const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
const bySubject = async (subject: string) =>
  (await db.select().from(messages).where(eq(messages.subject, subject)))[0]!;

describe('sender rules', () => {
  it('moves the sender’s stored mail now, keeping anything placed by hand', async () => {
    const first = await bySubject('Staff PM role at Acme (remote)');
    const second = await bySubject('Following up: Staff PM at Acme');
    expect(second.fromAddress).toBe(first.fromAddress);
    await setCategoryByHand(db, [second.id], 'needs_you');

    const response = await post('/api/sender-rules', {
      match: ` ${first.fromAddress.toUpperCase()} `,
      category: 'recruiter',
    });

    expect(response.json()).toEqual({ moved: 1 });
    expect(await bySubject('Staff PM role at Acme (remote)')).toMatchObject({
      category: 'recruiter',
      categoryRule: 'sender-rule',
    });
    expect((await bySubject('Following up: Staff PM at Acme')).category).toBe('needs_you');
    expect((await app.inject({ method: 'GET', url: '/api/learned' })).json().senderRules).toEqual([
      expect.objectContaining({ match: first.fromAddress, category: 'recruiter' }),
    ]);
  });

  it('accepts a whole domain', async () => {
    const response = await post('/api/sender-rules', { match: '@example.com', category: 'fyi' });
    expect(response.statusCode).toBe(200);
  });

  it.each(['acme', 'pat@', 'pat @acme.example', '@acme'])('refuses “%s”', async (match) => {
    const response = await post('/api/sender-rules', { match, category: 'fyi' });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/email address, or a domain/);
  });

  it('puts mail back where it was when a rule is removed', async () => {
    const pm = await bySubject('Staff PM role at Acme (remote)');
    await post('/api/sender-rules', { match: pm.fromAddress, category: 'spam' });
    await post('/api/sender-rules/remove', { match: pm.fromAddress });
    expect((await bySubject('Staff PM role at Acme (remote)')).category).toBe(pm.category);
  });
});

describe('examples', () => {
  it('saves the sender, subject, snippet and category, never more', async () => {
    const pm = await bySubject('Staff PM role at Acme (remote)');
    await setCategoryByHand(db, [pm.id], 'recruiter');

    expect((await post('/api/examples', { messageId: pm.id })).json()).toEqual({ saved: true });
    // Saving again updates rather than duplicating.
    await post('/api/examples', { messageId: pm.id });

    const rows = await db.select().from(learnedExamples);
    expect(rows).toEqual([
      {
        id: expect.any(Number),
        messageId: pm.id,
        fromName: pm.fromName,
        fromAddress: pm.fromAddress,
        subject: 'Staff PM role at Acme (remote)',
        snippet: pm.snippet,
        category: 'recruiter',
        createdAt: expect.any(Date),
      },
    ]);

    const listed = (await app.inject({ method: 'GET', url: '/api/learned' })).json().examples;
    expect(listed).toEqual([
      expect.objectContaining({ subject: pm.subject, category: 'recruiter' }),
    ]);
    expect(listed[0]).not.toHaveProperty('snippet');

    await post('/api/examples/remove', { id: rows[0]!.id });
    expect(await db.select().from(learnedExamples)).toEqual([]);
  });

  it('needs a category first', async () => {
    const unsorted = await bySubject('Quick question about the proposal');
    expect(unsorted.category).toBeNull();
    expect((await post('/api/examples', { messageId: unsorted.id })).statusCode).toBe(400);
  });
});
