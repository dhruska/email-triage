import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { messages, questions } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import type { FakeOllama } from '../fake-ollama/fake.js';
import { lazyGmail } from '../gmail/connection.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { testModelClient, useFakeOllama } from '../test/ollama.js';
import { resetDb } from '../test/reset-db.js';
import { createAsker } from './asker.js';
import { lookupStoredMail } from './lookup.js';
import {
  addQuestion,
  claimNextQuestion,
  getQuestion,
  listQuestions,
  removeAllQuestions,
  removeOldQuestions,
  removeQuestion,
  requeueInterrupted,
} from './store.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-10T17:00:00Z');
let mailbox: FakeMailbox;
let ollama: FakeOllama;
let logs: string[];
let resets: number;

beforeEach(async () => {
  await resetDb(db);
  mailbox = new FakeMailbox();
  useFakeMailbox(mailbox);
  ollama = useFakeOllama();
  logs = [];
  resets = 0;
});
afterAll(close);

function asker() {
  const gmail = lazyGmail(async () => testGmailClient());
  const reset = gmail.reset;
  gmail.reset = () => {
    resets += 1;
    reset();
  };
  return createAsker(db, {
    gmail,
    model: testModelClient(),
    modelName: 'qwen3.6:35b',
    timeZone: 'America/Chicago',
    now: () => NOW,
    log: (line) => logs.push(line),
  });
}

const deliverRoofQuote = () =>
  mailbox.deliver({
    from: 'Hale Roofing <office@roofing.example>',
    subject: 'Your roof estimate',
    // Archived long ago: only search reaches it.
    labels: [],
    receivedAt: new Date('2026-04-02T15:00:00Z'),
    text: 'The quote for the new roof is $14,200, good for 60 days.',
  });

describe('answering questions in the worker', () => {
  it('finds archived mail with Gmail search, reads it and saves the answer with its source', async () => {
    const id = deliverRoofQuote();
    mailbox.deliver({
      from: 'Smile Dental <hello@dental.example>',
      subject: 'Appointment reminder',
      receivedAt: new Date('2026-12-01T15:00:00Z'),
      text: 'See you Tuesday.',
    });
    const question = await addQuestion(db, '  What was the roof quote?  ');
    expect(question).toMatchObject({ question: 'What was the roof quote?', status: 'queued' });

    expect(await asker().answerNext()).toBe(true);
    const answered = await getQuestion(db, question.id);
    expect(answered).toMatchObject({
      status: 'answered',
      answer: 'From your mail: The quote for the new roof is $14,200, good for 60 days.',
      found: true,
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
      steps: [
        { kind: 'search', query: 'roof quote', found: 1 },
        { kind: 'read', count: 1 },
      ],
      problem: null,
    });
    expect(answered?.finishedAt).toEqual(NOW);

    // Ask thinks first and has room for several emails; it never sends a cloud model anything.
    expect(ollama.askTurns[0]).toMatchObject({
      think: true,
      options: { temperature: 0, num_ctx: 32768 },
    });
    expect(ollama.askTurns[0]!.tools).toEqual([
      'search_mail',
      'read_emails',
      'find_stored_mail',
      'answer',
    ]);
    // Logs say how it went, never the question, the answer or anything from the mail.
    expect(logs).toEqual([
      expect.stringMatching(/^Answered a question in \d+s \(1 search\(es\), 1 source\(s\)\)$/),
    ]);
    expect(logs.join()).not.toMatch(/roof|quote|Hale/i);
  });

  it('says plainly when the mail doesn’t have the answer', async () => {
    const question = await addQuestion(db, 'When does my passport expire?');
    await asker().answerNext();
    expect(await getQuestion(db, question.id)).toMatchObject({
      status: 'answered',
      answer: 'I couldn’t find that in your mail.',
      found: false,
      sources: [],
    });
  });

  it('records that the model isn’t running, in plain words', async () => {
    ollama.mode = 'offline';
    const question = await addQuestion(db, 'What was the roof quote?');
    await asker().answerNext();
    const failed = await getQuestion(db, question.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.problem).toMatch(/^The local model isn’t running/);
    expect(logs).toEqual(['Couldn’t answer a question (MODEL_OFFLINE)']);
  });

  it('records a Gmail sign-in that stopped working, and connects again next time', async () => {
    mailbox.failNext(401, 'authError');
    const question = await addQuestion(db, 'What was the roof quote?');
    await asker().answerNext();
    const failed = await getQuestion(db, question.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.problem).toBeTruthy();
    expect(resets).toBe(1);
  });

  it('does nothing when no question is waiting', async () => {
    expect(await asker().answerNext()).toBe(false);
    expect(ollama.askTurns).toEqual([]);
  });
});

describe('the question queue', () => {
  it('takes questions oldest first, one at a time', async () => {
    const first = await addQuestion(db, 'First?');
    const second = await addQuestion(db, 'Second?');
    expect((await claimNextQuestion(db, NOW))?.id).toBe(first.id);
    expect((await claimNextQuestion(db, NOW))?.id).toBe(second.id);
    expect(await claimNextQuestion(db, NOW)).toBeNull();
  });

  it('asks again a question the worker was answering when it stopped', async () => {
    const question = await addQuestion(db, 'What was the roof quote?');
    await claimNextQuestion(db, NOW);
    expect(await requeueInterrupted(db)).toBe(1);
    expect(await getQuestion(db, question.id)).toMatchObject({ status: 'queued', startedAt: null });
  });

  it('refuses an empty or very long question', async () => {
    await expect(addQuestion(db, '   ')).rejects.toThrow(/can’t be empty/);
    await expect(addQuestion(db, 'why '.repeat(200))).rejects.toThrow(/at most 500/);
  });

  it('lists newest first, and removes one, all, or those older than 6 months', async () => {
    const old = await addQuestion(db, 'Old?');
    const keep = await addQuestion(db, 'Recent?');
    const gone = await addQuestion(db, 'Remove me?');
    // Just over 6 months before NOW.
    await db
      .update(questions)
      .set({ createdAt: new Date('2026-06-09T00:00:00Z') })
      .where(eq(questions.id, old.id));
    expect((await listQuestions(db)).map((q) => q.question)).toEqual([
      'Remove me?',
      'Recent?',
      'Old?',
    ]);
    expect(await removeOldQuestions(db, NOW)).toBe(1);
    expect(await removeQuestion(db, gone.id)).toBe(true);
    expect(await removeQuestion(db, gone.id)).toBe(false);
    expect((await listQuestions(db)).map((q) => q.id)).toEqual([keep.id]);
    expect(await removeAllQuestions(db)).toBe(1);
  });
});

describe('looking up stored mail', () => {
  const row = (id: string, values: Partial<typeof messages.$inferInsert>) => ({
    id,
    threadId: id,
    inInbox: true,
    unread: false,
    receivedAt: NOW,
    ...values,
  });

  it('filters by category, sender, days in the Mac’s time zone, inbox and due date', async () => {
    await db.insert(messages).values([
      row('r1', {
        category: 'recruiter',
        fromName: 'Sam Rivers',
        fromAddress: 'sam@talent.example',
        // 11:30pm on December 1 in Chicago.
        receivedAt: new Date('2026-12-02T05:30:00Z'),
        inInbox: false,
        extracted: {
          recruiter: {
            company: 'Acme',
            role: 'Director',
            level: null,
            pay: null,
            location: null,
            remote: true,
          },
        },
      }),
      row('r2', { category: 'recruiter', receivedAt: new Date('2026-12-03T15:00:00Z') }),
      row('b1', {
        category: 'bills',
        deadline: '2026-12-15',
        fromAddress: 'billing@power.example',
      }),
      row('b2', { category: 'bills', fromAddress: 'billing@water.example' }),
    ]);

    const ids = async (filters: Parameters<typeof lookupStoredMail>[1]) =>
      (await lookupStoredMail(db, filters, 'America/Chicago')).rows.map((r) => r.id);
    expect(await ids({ category: 'recruiter' })).toEqual(['r2', 'r1']);
    expect(await ids({ category: 'recruiter', after: '2026-12-02' })).toEqual(['r2']);
    expect(await ids({ category: 'recruiter', before: '2026-12-02' })).toEqual(['r1']);
    expect(await ids({ from: 'SAM rivers' })).toEqual(['r1']);
    expect(await ids({ from: '%' })).toEqual([]);
    expect(await ids({ inInbox: false })).toEqual(['r1']);
    expect(await ids({ hasDeadline: true })).toEqual(['b1']);

    const found = await lookupStoredMail(db, { from: 'talent' }, 'America/Chicago');
    expect(found.total).toBe(1);
    expect(found.rows[0]!.recruiter).toMatchObject({ company: 'Acme', remote: true });
  });
});
