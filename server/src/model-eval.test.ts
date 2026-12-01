import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from './db/client.js';
import { learnedExamples, messages } from './db/schema.js';
import { getTestDatabaseUrl } from './env.js';
import { FakeMailbox } from './fake-gmail/mailbox.js';
import { seedMailbox } from './fake-gmail/seed.js';
import { evaluateModel } from './model-eval.js';
import { setCategoryByHand } from './sync/store.js';
import { syncOnce } from './sync/sync.js';
import { testGmailClient, useFakeMailbox } from './test/google.js';
import { testModelClient, useFakeOllama } from './test/ollama.js';
import { resetDb } from './test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
let mailbox: FakeMailbox;

beforeEach(async () => {
  await resetDb(db);
  mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
  await syncOnce(db, testGmailClient(), { now: () => NOW });
});
afterAll(close);

const idOf = async (subject: string) =>
  (await db.select().from(messages).where(eq(messages.subject, subject)))[0]!.id;

async function run(limit = 50) {
  const lines: string[] = [];
  await evaluateModel({
    db,
    gmail: testGmailClient(),
    model: testModelClient(),
    modelName: 'qwen3.6:35b',
    limit,
    log: (line) => lines.push(line),
  });
  return lines;
}

describe('model:eval', () => {
  it('measures the model against mail sorted by hand, printing counts only', async () => {
    const ollama = useFakeOllama();
    await setCategoryByHand(db, [await idOf('Staff PM role at Acme (remote)')], 'recruiter');
    await setCategoryByHand(db, [await idOf('Dinner Saturday?')], 'needs_you');
    await setCategoryByHand(db, [await idOf('Quick question about the proposal')], 'needs_you');
    const before = await db.select().from(messages);

    const lines = await run();

    expect(lines).toEqual([
      'Measuring qwen3.6:35b against 3 email(s) you sorted…',
      'Right: 2 of 3 (67%)',
      'By the category you chose:',
      '  Needs you: 1 of 2',
      '  Recruiter: 1 of 1',
      'By how sure the model was:',
      '  90% sure or more: 1 email(s), 100% right',
      '  70 to 89% sure: 1 email(s), 100% right',
      '  under 50% sure: 1 email(s), 0% right',
      'Under the confidence setting (0.7): 1 email(s) would have stayed Unsorted or kept their rule category.',
      'Time: 1.3s per email on average.',
      'Nothing was saved.',
    ]);
    expect(lines.join('\n')).not.toMatch(/Staff PM|Dinner|Quick question|example\.com/);
    expect(await db.select().from(messages)).toEqual(before);
    expect(ollama.chats).toHaveLength(3);
  });

  it('respects the limit, newest first', async () => {
    const ollama = useFakeOllama();
    await setCategoryByHand(db, [await idOf('Staff PM role at Acme (remote)')], 'recruiter');
    await setCategoryByHand(db, [await idOf('Dinner Saturday?')], 'needs_you');
    await run(1);
    expect(ollama.chats.map((c) => c.subject)).toEqual(['Dinner Saturday?']);
  });

  it('doesn’t let an email’s own example give the answer away', async () => {
    const ollama = useFakeOllama();
    const id = await idOf('Dinner Saturday?');
    await setCategoryByHand(db, [id], 'needs_you');
    await db.insert(learnedExamples).values({
      messageId: id,
      fromAddress: 'jordan.lee@example.com',
      subject: 'Dinner Saturday?',
      category: 'needs_you',
    });
    await db.insert(learnedExamples).values({
      messageId: 'other',
      fromAddress: 'pat@acme.example',
      subject: 'Another example',
      category: 'recruiter',
    });
    await run();
    expect(ollama.chats[0]!.exampleSubjects).toEqual(['Another example']);
  });

  it('explains when there’s nothing to measure against yet', async () => {
    useFakeOllama();
    await expect(run()).rejects.toThrow(/Sort some mail by hand/);
  });
});
