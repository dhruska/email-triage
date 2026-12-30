import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addQuestion } from '../ask/store.js';
import { buildApp } from '../app.js';
import { UserError } from '../cli.js';
import { createDb } from '../db/client.js';
import { messages, questions } from '../db/schema.js';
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
    expect(body.messages).toHaveLength(mailbox.inboxSize);
    expect(body.messages[0]).toMatchObject({
      subject: 'Dinner Saturday?',
      fromName: 'Jordan Lee',
      unread: true,
      category: null,
      hasUnsubscribe: false,
    });
    expect(body.messages[0]).not.toHaveProperty('listUnsubscribe');
    // The hike conversation's two emails count once.
    expect(body.counts).toMatchObject({ newsletters: 10, security: 3, unsorted: 8 });
  });

  it('counts conversations, not emails', async () => {
    const before = (await list()).json();
    const hike = before.messages.filter((m: { threadId: string }) => m.threadId === 'thread-hike');
    expect(hike).toHaveLength(2);
    const key = hike[0].category ?? 'unsorted';
    const emailsInCategory = before.messages.filter(
      (m: { category: string | null }) => (m.category ?? 'unsorted') === key,
    ).length;
    expect(before.counts[key]).toBe(emailsInCategory - 1);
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

describe('GET /api/messages/senders', () => {
  type Sender = { address: string; ids: string[]; keptIds: string[] };
  const BANK = 'alerts@brightbank.example.com';
  const senders = async (query = ''): Promise<Sender[]> => {
    const response = await app.inject({ method: 'GET', url: `/api/messages/senders${query}` });
    return response.json().senders;
  };
  const from = async (address: string, query = '') =>
    (await senders(query)).find((sender) => sender.address === address);

  it('covers the whole inbox, most emails first, unsubscribe or not', async () => {
    const all = await senders();
    const sizes = all.map((sender) => sender.ids.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(all.flatMap((sender) => sender.ids)).toHaveLength(mailbox.inboxSize);
    expect(all.find((sender) => sender.address === BANK)).toMatchObject({
      name: 'Bright Bank',
      unread: 1,
      newestSubject: 'Your November statement is ready',
      ids: [
        await idOf('Your November statement is ready'),
        await idOf('Autopay scheduled for your card'),
      ],
      keptIds: [],
    });
  });

  it('counts senders beyond the emails the inbox list loads', async () => {
    const [row] = await db.select().from(messages).where(eq(messages.fromAddress, BANK)).limit(1);
    await db.insert(messages).values(
      Array.from({ length: 1200 }, (_, n) => ({
        ...row!,
        id: `extra${n}`,
        threadId: `extra${n}`,
      })),
    );
    expect((await from(BANK))!.ids).toHaveLength(1202);
  });

  it('treats an address written in different cases as one sender', async () => {
    const id = await idOf('Autopay scheduled for your card');
    await db
      .update(messages)
      .set({ fromAddress: 'Alerts@BrightBank.example.com' })
      .where(eq(messages.id, id));
    expect((await from(BANK))!.ids).toHaveLength(2);
    expect((await list(`?sender=${BANK}`)).json().messages).toHaveLength(2);
  });

  it('lists kept emails apart, and can show only those', async () => {
    const kept = await idOf('Autopay scheduled for your card');
    await post('/api/messages/keep', { ids: [kept] });
    expect(await from(BANK)).toMatchObject({
      ids: [await idOf('Your November statement is ready')],
      keptIds: [kept],
    });
    expect(await senders('?kept=true')).toEqual([
      expect.objectContaining({ address: BANK, ids: [], keptIds: [kept] }),
    ]);
    expect((await list(`?sender=${BANK}&kept=true`)).json().messages).toHaveLength(1);
  });

  it('covers only the chosen category, and leaves out archived mail', async () => {
    const id = await idOf('Your November statement is ready');
    await post('/api/messages/category', { ids: [id], category: 'fyi' });
    expect((await from(BANK, '?category=fyi'))!.ids).toEqual([id]);
    await post('/api/messages/archive', { ids: [id] });
    expect(await from(BANK, '?category=fyi')).toBeUndefined();
    expect((await app.inject('/api/messages/senders?category=made-up')).statusCode).toBe(400);
  });
});

describe('archiving', () => {
  it('archives in Gmail and takes the mail out of the inbox list, and Undo puts it back', async () => {
    const ids = [await idOf('Ends tonight: 30% off everything'), await idOf('Your weekly digest')];
    const inbox = mailbox.inboxSize;
    const archived = await post('/api/messages/archive', { ids });
    expect(archived.json()).toEqual({ archived: 2 });
    for (const id of ids) expect(mailbox.labels(id)).not.toContain('INBOX');
    expect((await list()).json().messages).toHaveLength(inbox - 2);

    await post('/api/messages/unarchive', { ids });
    for (const id of ids) expect(mailbox.labels(id)).toContain('INBOX');
    expect((await list()).json().messages).toHaveLength(mailbox.inboxSize);
  });

  it('refuses bad IDs and empty or oversized selections', async () => {
    expect((await post('/api/messages/archive', { ids: [] })).statusCode).toBe(400);
    expect((await post('/api/messages/archive', { ids: ['../profile'] })).statusCode).toBe(400);
    const tooMany = Array.from({ length: 1001 }, (_, n) => `m${n}`);
    expect((await post('/api/messages/archive', { ids: tooMany })).statusCode).toBe(400);
  });
});

describe('keeping mail in the inbox', () => {
  it('keeps the whole conversation, leaves Gmail alone, and Undo un-keeps just those', async () => {
    const before = (await list()).json();
    const hike = before.messages
      .filter((m: { threadId: string }) => m.threadId === 'thread-hike')
      .map((m: { id: string }) => m.id);
    expect(hike.length).toBeGreaterThan(1);

    const response = await post('/api/messages/keep', { ids: [hike[0]] });
    expect([...response.json().kept].sort()).toEqual([...hike].sort());
    const kept = (await list()).json().messages.filter((m: { kept: boolean }) => m.kept);
    expect(kept.map((m: { id: string }) => m.id).sort()).toEqual([...hike].sort());
    for (const id of hike) {
      const [row] = await db.select().from(messages).where(eq(messages.id, id));
      expect(row!.inInbox).toBe(true);
    }

    await post('/api/messages/unkeep', { ids: response.json().kept });
    expect((await list()).json().messages.some((m: { kept: boolean }) => m.kept)).toBe(false);
  });

  it('reports only newly kept emails, so Undo leaves earlier keeps alone', async () => {
    const [first] = (await list()).json().messages;
    await post('/api/messages/keep', { ids: [first.id] });
    expect((await post('/api/messages/keep', { ids: [first.id] })).json()).toEqual({ kept: [] });
  });

  it('refuses bad IDs', async () => {
    expect((await post('/api/messages/keep', { ids: ['../etc'] })).statusCode).toBe(400);
    expect((await post('/api/messages/unkeep', { ids: [] })).statusCode).toBe(400);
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
  const thread = (id: string) => app.inject({ method: 'GET', url: `/api/messages/${id}/thread` });

  it('fetches the email live from Gmail, marks it read there, and isn’t cached', async () => {
    const id = await idOf('Acme Weekly: 5 ideas for a cozy winter');
    const response = await thread(id);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const [email] = response.json().emails;
    expect(response.json().emails).toHaveLength(1);
    expect(email).toMatchObject({
      id,
      subject: 'Acme Weekly: 5 ideas for a cozy winter',
      fromName: 'Acme Weekly',
      // For Apple Mail's message: links; read live, never stored.
      messageId: `${id}@mail.example.com`,
      text: null,
      hasEmbeddedImages: false,
      unread: true,
      inInbox: true,
      sent: false,
    });
    expect(email.html).toContain('tracker.example.com/pixel.gif');
    expect(email).not.toHaveProperty('labelIds');

    expect(mailbox.labels(id)).not.toContain('UNREAD');
    expect((await db.select().from(messages).where(eq(messages.id, id)))[0]?.unread).toBe(false);
    expect(mailbox.requests.some((r) => /threads\/[^?]+\?format=full/.test(r))).toBe(true);
  });

  it('shows the whole conversation oldest first, with your replies, and marks it all read', async () => {
    const answer = await idOf('Re: Hike Sunday?');
    const response = await thread(answer);
    const emails = response.json().emails;
    expect(
      emails.map((e: { subject: string; sent: boolean; inInbox: boolean; unread: boolean }) => [
        e.subject,
        e.sent,
        e.inInbox,
        e.unread,
      ]),
    ).toEqual([
      ['Hike Sunday?', false, true, false],
      ['Re: Hike Sunday?', true, false, false],
      ['Re: Hike Sunday?', false, true, true],
    ]);
    expect(emails[1].text).toBe('I’m in. What time?');
    expect(mailbox.labels(answer)).not.toContain('UNREAD');
  });

  it('doesn’t ask Gmail to mark an already-read conversation read', async () => {
    const id = await idOf('Receipt for your Acme order #10482');
    mailbox.requests.length = 0;
    await thread(id);
    expect(mailbox.requests.filter((r) => r.includes('odify'))).toEqual([]);
  });

  it('says so when the email is gone from Gmail', async () => {
    const id = await idOf('Dinner Saturday?');
    mailbox.remove(id);
    const response = await thread(id);
    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe('That email is no longer in Gmail.');
  });

  it('says so when the email isn’t one Email Triage knows', async () => {
    const response = await thread('made-up-id');
    expect(response.statusCode).toBe(404);
  });

  it('opens mail that never reached the inbox when a kept Ask answer gives it as a source', async () => {
    const id = mailbox.deliver({
      from: 'Hale Roofing <office@roofing.example>',
      subject: 'Your roof estimate',
      labels: [],
      receivedAt: new Date('2026-04-02T15:00:00Z'),
      text: 'The quote is $14,200.',
    });
    expect((await thread(id)).statusCode).toBe(404);

    const question = await addQuestion(db, 'What was the roof quote?');
    await db
      .update(questions)
      .set({
        status: 'answered',
        sources: [
          {
            id,
            threadId: id,
            fromName: 'Hale Roofing',
            fromAddress: 'office@roofing.example',
            subject: 'Your roof estimate',
            receivedAt: '2026-04-02T15:00:00.000Z',
          },
        ],
      })
      .where(eq(questions.id, question.id));
    const response = await thread(id);
    expect(response.statusCode).toBe(200);
    expect(response.json().emails[0]).toMatchObject({
      id,
      text: 'The quote is $14,200.',
      inInbox: false,
    });

    // Once the answer is removed, so is the way in.
    await post('/api/questions/remove', { id: question.id });
    expect((await thread(id)).statusCode).toBe(404);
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
