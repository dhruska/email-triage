import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { learnedExamples, messages, senderRules } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeOllama } from '../fake-ollama/fake.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { lazyGmail } from '../gmail/connection.js';
import { setAppSetting } from '../settings.js';
import { getSyncState, resortStoredMessages, setCategoryByHand } from '../sync/store.js';
import { syncOnce } from '../sync/sync.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { testModelClient, useFakeOllama } from '../test/ollama.js';
import { resetDb } from '../test/reset-db.js';
import { createClassifier } from './classifier.js';
import { countWaiting } from './store.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
let mailbox: FakeMailbox;
let ollama: FakeOllama;
let logs: string[];

beforeEach(async () => {
  await resetDb(db);
  mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
  ollama = useFakeOllama();
  logs = [];
});
afterAll(close);

const sync = () => syncOnce(db, testGmailClient(), { now: () => NOW });
const classifier = () =>
  createClassifier(db, {
    gmail: lazyGmail(async () => testGmailClient()),
    model: testModelClient(),
    now: () => NOW,
    log: (line) => logs.push(line),
  });
const bySubject = async (subject: string) =>
  (await db.select().from(messages).where(eq(messages.subject, subject)))[0]!;

describe('the first run', () => {
  it('sends only unsorted mail and the categories that need a summary to the model', async () => {
    await sync();
    const rows = await db.select().from(messages);
    for (const row of rows) {
      const wanted =
        row.category === null ||
        ['needs_you', 'bills', 'security', 'receipts'].includes(row.category);
      expect([row.subject, row.classifyStatus]).toEqual([
        row.subject,
        wanted ? 'pending' : 'skipped',
      ]);
    }
    expect(rows.some((r) => r.classifyStatus === 'skipped')).toBe(true);
  });

  it('sends every new email after that, except Gmail’s spam', async () => {
    await sync();
    mailbox.deliver({
      from: 'Acme Weekly <newsletter@acmeweekly.example.com>',
      subject: 'Acme Weekly: a new issue',
      receivedAt: NOW,
      headers: { 'List-Unsubscribe': '<https://acmeweekly.example.com/u>' },
    });
    mailbox.deliver({
      from: 'Prize Desk <winner@prizes.example.com>',
      subject: 'Claim your prize',
      receivedAt: NOW,
      labels: ['INBOX', 'SPAM'],
    });
    await sync();
    expect((await bySubject('Acme Weekly: a new issue')).classifyStatus).toBe('pending');
    expect((await bySubject('Claim your prize')).classifyStatus).toBe('skipped');
  });
});

describe('sorting with the model', () => {
  it('sorts waiting mail newest first, saving the summary and flags but never the body', async () => {
    await sync();
    const waiting = await countWaiting(db);
    expect(waiting).toBeGreaterThan(5);

    expect(await classifier().drain()).toEqual({ sorted: waiting, detailed: 0 });

    expect(await countWaiting(db)).toBe(0);
    const subjects = ollama.chats.map((c) => c.subject);
    const sortedByDate = [...(await db.select().from(messages))]
      .filter((r) => subjects.includes(r.subject))
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .map((r) => r.subject);
    expect(subjects).toEqual(sortedByDate);

    const recruiter = await bySubject('Staff PM role at Acme (remote)');
    expect(recruiter).toMatchObject({
      category: 'recruiter',
      categoryRule: 'model',
      categorySetBy: 'model',
      modelCategory: 'recruiter',
      confidence: 0.92,
      summary: 'About: Staff PM role at Acme (remote)',
      classifyStatus: 'done',
      classifiedWith: 'qwen3.6:35b',
      classifiedAt: NOW,
      extracted: { recruiter: expect.objectContaining({ company: 'Acme', remote: true }) },
    });
    expect(Object.keys(recruiter)).not.toContain('body');
    expect((await getSyncState(db)).modelReady).toBe('qwen3.6:35b');
  });

  it('leaves mail Unsorted when the model isn’t sure, keeping its guess', async () => {
    await sync();
    ollama.answers.set('Quick question', { category: 'needs_you', confidence: 0.55 });
    await classifier().drain();
    expect(await bySubject('Quick question about the proposal')).toMatchObject({
      category: null,
      modelCategory: 'needs_you',
      confidence: 0.55,
      classifyStatus: 'done',
    });
  });

  it('uses the confidence threshold setting', async () => {
    await setAppSetting(db, 'confidenceThreshold', 0.5);
    await sync();
    ollama.answers.set('Quick question', { category: 'needs_you', confidence: 0.55 });
    await classifier().drain();
    expect((await bySubject('Quick question about the proposal')).category).toBe('needs_you');
  });

  it('keeps a built-in rule’s category when the model isn’t sure', async () => {
    await sync();
    const bill = await bySubject('Your water bill is due December 5');
    expect(bill).toMatchObject({ category: 'bills', classifyStatus: 'pending' });
    ollama.answers.set('water bill', {
      category: 'fyi',
      confidence: 0.4,
      deadline: '2026-12-05',
      amount: { value: 61.2, currency: 'USD' },
    });
    await classifier().drain();
    expect(await bySubject('Your water bill is due December 5')).toMatchObject({
      category: 'bills',
      categorySetBy: 'rule',
      deadline: '2026-12-05',
      amountValue: '61.20',
      amountCurrency: 'USD',
    });
  });

  it('never changes a category chosen by hand, or one from the user’s own rule', async () => {
    await db.insert(senderRules).values({ match: '@acme.example.com', category: 'fyi' });
    await sync();
    const pm = await bySubject('Staff PM role at Acme (remote)');
    await setCategoryByHand(db, [pm.id], 'needs_you');
    ollama.answers.set('Dinner', { category: 'spam', confidence: 0.99 });
    const dinner = await bySubject('Dinner Saturday?');
    await setCategoryByHand(db, [dinner.id], 'needs_you');
    await classifier().drain();

    expect(await bySubject('Dinner Saturday?')).toMatchObject({
      category: 'needs_you',
      categorySetBy: 'user',
    });
  });

  it('keeps the model’s choice when the next sync sees the message again', async () => {
    await sync();
    await classifier().drain();
    const pm = await bySubject('Staff PM role at Acme (remote)');
    mailbox.changeLabels(pm.id, [], ['UNREAD']);
    await sync();
    expect(await bySubject('Staff PM role at Acme (remote)')).toMatchObject({
      category: 'recruiter',
      categorySetBy: 'model',
      unread: false,
    });
  });

  it('lets a sender rule added later win over the model', async () => {
    await sync();
    await classifier().drain();
    const pm = await bySubject('Staff PM role at Acme (remote)');
    await db.insert(senderRules).values({ match: pm.fromAddress, category: 'fyi' });
    await resortStoredMessages(db);
    expect(await bySubject('Staff PM role at Acme (remote)')).toMatchObject({
      category: 'fyi',
      categoryRule: 'sender-rule',
      modelCategory: 'recruiter',
    });
  });

  it('passes learned examples to the model', async () => {
    await db.insert(learnedExamples).values({
      messageId: 'x1',
      fromAddress: 'jo@acme.example.com',
      subject: 'Hiring at Acme',
      snippet: 'We are hiring',
      category: 'recruiter',
    });
    await sync();
    await classifier().drain();
    expect(ollama.chats.length).toBeGreaterThan(0);
  });

  it('logs counts only, never subjects or senders', async () => {
    await sync();
    await classifier().drain();
    const text = logs.join('\n');
    expect(text).toMatch(/Sorted \d+ email/);
    expect(text).not.toMatch(/Staff PM|Dinner|example\.com/);
  });
});

describe('problems', () => {
  it('records that the model isn’t running, keeps mail waiting, and clears it once it’s back', async () => {
    await sync();
    const waiting = await countWaiting(db);
    ollama.mode = 'offline';
    const sorter = classifier();
    expect(await sorter.drain()).toEqual({ sorted: 0, stoppedBy: 'MODEL' });
    expect(await getSyncState(db)).toMatchObject({
      modelProblemCode: 'MODEL_OFFLINE',
      modelProblemMessage: expect.stringMatching(/isn’t running/),
      modelReady: null,
    });
    expect(await countWaiting(db)).toBe(waiting);

    ollama.mode = 'ok';
    expect((await sorter.drain()).sorted).toBe(waiting);
    expect(await getSyncState(db)).toMatchObject({
      modelProblemCode: null,
      modelReady: 'qwen3.6:35b',
    });
  });

  it('records a missing model with the command to download it', async () => {
    await setAppSetting(db, 'model', 'qwen3:8b');
    await sync();
    await classifier().drain();
    expect((await getSyncState(db)).modelProblemMessage).toMatch(/ollama pull qwen3:8b/);
  });

  it('notices when the model setting changes', async () => {
    await sync();
    const sorter = classifier();
    await sorter.checkModel();
    ollama.models.push({ name: 'qwen3:8b', capabilities: ['completion'] });
    await setAppSetting(db, 'model', 'qwen3:8b');
    await sorter.drain();
    expect(new Set(ollama.chats.map((c) => c.model))).toEqual(new Set(['qwen3:8b']));
  });

  it('gives up on an email after three bad replies, and moves on', async () => {
    await sync();
    const waiting = await countWaiting(db);
    const sorter = classifier();
    ollama.mode = 'bad-reply';
    await sorter.checkModel();
    // Each pass tries every waiting email once; the third pass gives up on all of them.
    for (let i = 0; i < 3; i += 1) await sorter.drain();
    expect(await countWaiting(db)).toBe(0);
    const failed = (await db.select().from(messages)).filter((r) => r.classifyStatus === 'failed');
    expect(failed).toHaveLength(waiting);
    expect(failed[0]).toMatchObject({ classifyAttempts: 3, summary: null });
    expect((await getSyncState(db)).modelProblemCode).toBeNull();
  });

  it('skips an email deleted in Gmail before the model read it', async () => {
    await sync();
    const pm = await bySubject('Staff PM role at Acme (remote)');
    mailbox.remove(pm.id);
    await classifier().drain();
    expect((await bySubject('Staff PM role at Acme (remote)')).classifyStatus).toBe('skipped');
  });
});

describe('retention dates', () => {
  it('notes when mail leaves the inbox, and forgets it if it comes back', async () => {
    await sync();
    const pm = await bySubject('Staff PM role at Acme (remote)');
    expect(pm.leftInboxAt).toBeNull();
    mailbox.changeLabels(pm.id, [], ['INBOX']);
    await sync();
    expect((await bySubject('Staff PM role at Acme (remote)')).leftInboxAt).toEqual(NOW);
    mailbox.changeLabels(pm.id, ['INBOX'], []);
    await sync();
    expect((await bySubject('Staff PM role at Acme (remote)')).leftInboxAt).toBeNull();
  });
});

describe('job details for mail moved to Recruiter', () => {
  const FOLLOW_UP = 'Following up: Staff PM at Acme';

  it('reads only the details, keeping the category chosen by hand', async () => {
    await sync();
    await classifier().drain();
    const before = await bySubject(FOLLOW_UP);
    expect(before.category).not.toBe('recruiter');
    await setCategoryByHand(db, [before.id], 'recruiter');
    ollama.chats.length = 0;

    expect(await classifier().drain()).toEqual({ sorted: 0, detailed: 1 });

    const after = await bySubject(FOLLOW_UP);
    expect(after).toMatchObject({
      category: 'recruiter',
      categorySetBy: 'user',
      recruiterStatus: 'done',
      extracted: { recruiter: expect.objectContaining({ company: 'Acme', role: 'Staff PM' }) },
    });
    // A details-only request: its schema has no category to choose.
    expect(ollama.chats).toHaveLength(1);
    expect(ollama.chats[0]!.format).not.toHaveProperty('properties.category');
    expect(Object.keys(after)).not.toContain('body');
  });

  it('reads details for mail a sender rule puts in Recruiter', async () => {
    await sync();
    await classifier().drain();
    const row = await bySubject(FOLLOW_UP);
    await db.insert(senderRules).values({ match: row.fromAddress, category: 'recruiter' });
    await resortStoredMessages(db);
    const result = await classifier().drain();
    expect(result.detailed).toBeGreaterThanOrEqual(1);
    expect((await bySubject(FOLLOW_UP)).recruiterStatus).toBe('done');
  });

  it('doesn’t read again what the model already found while sorting', async () => {
    await sync();
    await classifier().drain();
    const original = await bySubject('Staff PM role at Acme (remote)');
    expect(original.extracted).toMatchObject({
      recruiter: { pay: { min: 180_000, max: 220_000, currency: 'USD', period: 'year' } },
    });
    expect(original.recruiterStatus).toBeNull();
  });

  it('never overwrites details corrected by hand', async () => {
    await sync();
    await classifier().drain();
    const row = await bySubject(FOLLOW_UP);
    const mine = {
      recruiter: {
        company: 'Mine',
        role: null,
        level: null,
        pay: null,
        location: null,
        remote: null,
      },
    };
    await db
      .update(messages)
      .set({ recruiterEdited: true, extracted: mine })
      .where(eq(messages.id, row.id));
    await setCategoryByHand(db, [row.id], 'recruiter');
    expect((await classifier().drain()).detailed ?? 0).toBe(0);
    expect((await bySubject(FOLLOW_UP)).extracted).toEqual(mine);
  });

  it('gives up on one email the model can’t answer for', async () => {
    await sync();
    await classifier().drain();
    const row = await bySubject(FOLLOW_UP);
    await setCategoryByHand(db, [row.id], 'recruiter');
    ollama.mode = 'bad-reply';
    expect(await classifier().drain()).toEqual({ sorted: 0, detailed: 0 });
    expect((await bySubject(FOLLOW_UP)).recruiterStatus).toBe('failed');
    expect(logs.join('\n')).toMatch(
      /Couldn’t read the job details of one email \(MODEL_BAD_REPLY\)/,
    );
  });
});
