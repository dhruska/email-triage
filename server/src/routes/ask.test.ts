import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { saveAnswer } from '../ask/store.js';
import { createDb } from '../db/client.js';
import { pushDevices, questions } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { notifyAnswers } from '../push/answers.js';
import type { PushDevice, PushMessage } from '../push/send.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const app = buildApp(db, { requireLogin: false });
const NOW = new Date('2026-12-10T17:00:00Z');

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

const post = (url: string, payload?: object) =>
  app.inject({ method: 'POST', url, ...(payload && { payload }) });
const get = (url: string) => app.inject({ method: 'GET', url });

describe('Ask routes', () => {
  it('queues a question for the worker and shows its answer once it’s ready', async () => {
    const asked = await post('/api/questions', { question: '  What was the roof quote?  ' });
    expect(asked.statusCode).toBe(200);
    const { question } = asked.json();
    expect(question).toMatchObject({
      question: 'What was the roof quote?',
      status: 'queued',
      steps: [],
      answer: null,
      sources: [],
      finishedAt: null,
    });

    await saveAnswer(
      db,
      question.id,
      {
        answer: 'Hale Roofing quoted $14,200.',
        found: true,
        sources: [
          {
            id: 'g1',
            threadId: 't1',
            fromName: 'Hale Roofing',
            fromAddress: 'office@roofing.example',
            subject: 'Your roof estimate',
            receivedAt: '2026-04-02T15:00:00.000Z',
          },
        ],
        steps: [{ kind: 'search', query: 'roof quote', found: 2 }],
      },
      NOW,
    );
    const one = await get(`/api/questions/${question.id}`);
    expect(one.headers['cache-control']).toBe('no-store');
    expect(one.json().question).toMatchObject({
      status: 'answered',
      answer: 'Hale Roofing quoted $14,200.',
      found: true,
      sources: [{ id: 'g1', subject: 'Your roof estimate' }],
      steps: [{ kind: 'search', query: 'roof quote', found: 2 }],
      finishedAt: NOW.toISOString(),
    });
    const all = await get('/api/questions');
    expect(all.headers['cache-control']).toBe('no-store');
    expect(all.json().questions.map((q: { id: number }) => q.id)).toEqual([question.id]);
  });

  it('refuses an empty or very long question', async () => {
    expect((await post('/api/questions', { question: '   ' })).json().message).toBe(
      'Type a question first.',
    );
    expect((await post('/api/questions', { question: 'why '.repeat(130) })).statusCode).toBe(400);
    expect((await post('/api/questions', {})).statusCode).toBe(400);
    expect((await get('/api/questions')).json().questions).toEqual([]);
  });

  it('removes one question, or all of them', async () => {
    const first = (await post('/api/questions', { question: 'First?' })).json().question;
    await post('/api/questions', { question: 'Second?' });
    expect((await post('/api/questions/remove', { id: first.id })).json()).toEqual({
      removed: true,
    });
    expect((await get(`/api/questions/${first.id}`)).statusCode).toBe(404);
    expect((await post('/api/questions/remove', { id: 'x' })).statusCode).toBe(400);
    expect((await post('/api/questions/clear')).json()).toEqual({ removed: 1 });
    expect((await get('/api/questions')).json().questions).toEqual([]);
  });
});

describe('the answer-ready notification', () => {
  it('says only that an answer is ready, once, and opens it', async () => {
    await db
      .insert(pushDevices)
      .values({ endpoint: 'https://web.push.apple.com/a', p256dh: 'k', auth: 'a' });
    const sent: PushMessage[] = [];
    const send = async (_device: PushDevice, message: PushMessage) => {
      sent.push(message);
      return 'sent' as const;
    };
    const answered = (await post('/api/questions', { question: 'What was the roof quote?' })).json()
      .question;
    const failed = (await post('/api/questions', { question: 'Secret plans?' })).json().question;
    const waiting = (await post('/api/questions', { question: 'Still waiting?' })).json().question;
    await saveAnswer(
      db,
      answered.id,
      { answer: 'Hale Roofing quoted $14,200.', found: true, sources: [], steps: [] },
      NOW,
    );
    await db
      .update(questions)
      .set({ status: 'failed', problem: 'The local model isn’t running.', finishedAt: NOW })
      .where(eq(questions.id, failed.id));

    expect(await notifyAnswers(db, { send, now: NOW })).toBe(2);
    expect(sent).toEqual([
      { title: 'Your answer is ready', url: `/ask?q=${answered.id}`, tag: `answer-${answered.id}` },
      {
        title: 'Your question couldn’t be answered',
        url: `/ask?q=${failed.id}`,
        tag: `answer-${failed.id}`,
      },
    ]);
    expect(JSON.stringify(sent)).not.toMatch(/roof|Secret|14,200/i);
    expect(await notifyAnswers(db, { send, now: NOW })).toBe(0);
    expect(sent).toHaveLength(2);
    expect(waiting.status).toBe('queued');
  });

  it('does nothing without a device', async () => {
    const question = (await post('/api/questions', { question: 'Roof?' })).json().question;
    await saveAnswer(db, question.id, { answer: 'x', found: true, sources: [], steps: [] }, NOW);
    expect(await notifyAnswers(db, { send: async () => 'sent', now: NOW })).toBe(0);
  });
});
