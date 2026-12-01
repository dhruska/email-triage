import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import type { RecruiterDetails } from '../model/classification.js';
import { setAppSetting } from '../settings.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T15:00:00Z');
const app = buildApp(db, {
  requireLogin: false,
  digest: { now: () => NOW, timeZone: 'America/New_York' },
});

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

const details = (overrides: Partial<RecruiterDetails> = {}): RecruiterDetails => ({
  company: 'Acme',
  role: 'Staff PM',
  level: 'Staff',
  pay: { min: 180_000, max: 220_000, currency: 'USD', period: 'year' },
  location: 'Seattle',
  remote: true,
  ...overrides,
});

let next = 0;
async function add(
  values: Partial<typeof messages.$inferInsert> & { details?: RecruiterDetails | null },
) {
  next += 1;
  const { details: job, ...rest } = values;
  const id = rest.id ?? `r${next}`;
  await db.insert(messages).values({
    id,
    threadId: rest.threadId ?? `t${next}`,
    fromName: 'Riley Chen',
    fromAddress: 'riley@talent.example.com',
    subject: `Role ${next}`,
    receivedAt: new Date(Date.UTC(2026, 10, 20, 12, next)),
    inInbox: true,
    unread: true,
    category: 'recruiter',
    extracted: job === undefined ? { recruiter: details() } : job ? { recruiter: job } : null,
    ...rest,
  });
  return id;
}

const log = async (query = '') =>
  (await app.inject({ method: 'GET', url: `/api/recruiters${query}` })).json();
const ids = (rows: Array<{ messageId: string }>) => rows.map((row) => row.messageId);
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });

describe('the recruiter log', () => {
  it('lists every Recruiter email, archived ones too, newest first', async () => {
    const old = await add({ inInbox: false, receivedAt: new Date('2024-01-05T12:00:00Z') });
    const recent = await add({});
    await add({ category: 'newsletters' });
    const result = await log();
    expect(ids(result.rows)).toEqual([recent, old]);
    expect(result.rows[1]).toMatchObject({ inInbox: false, emails: 1 });
  });

  it('shows one row per conversation, filling gaps from earlier emails', async () => {
    await add({ threadId: 'acme', details: details({ remote: null }) });
    const followUp = await add({
      threadId: 'acme',
      subject: 'Following up',
      details: details({ pay: null, location: null, remote: true, level: null }),
    });
    const [row] = (await log()).rows;
    expect(row).toMatchObject({
      messageId: followUp,
      subject: 'Following up',
      emails: 2,
      details: details({ remote: true }),
    });
  });

  it('shows rows with no details yet, and says when they’re being read', async () => {
    await add({ details: null, recruiterStatus: 'pending' });
    expect((await log()).rows[0]).toMatchObject({
      reading: true,
      details: { company: null, pay: null },
    });
  });

  it('marks rows matching the criteria, and filters', async () => {
    const seattle = await add({ details: details({ remote: false }) });
    const remote = await add({ details: details({ location: 'Austin', remote: true }) });
    const noPay = await add({ details: details({ pay: null }) });
    const archived = await add({ inInbox: false, details: details({ company: 'Globex' }) });

    expect((await log()).criteriaSet).toBe(false);
    await setAppSetting(db, 'recruiterMinPay', 200_000);
    await setAppSetting(db, 'recruiterLocations', ['Seattle']);
    const all = await log();
    expect(all.criteriaSet).toBe(true);
    expect(all.rows.find((r: { messageId: string }) => r.messageId === seattle).match).toEqual({
      matches: true,
    });
    expect(all.rows.find((r: { messageId: string }) => r.messageId === noPay).match).toEqual({
      matches: false,
      because: 'no-pay',
    });

    expect(ids((await log('?match=true')).rows).sort()).toEqual([archived, seattle].sort());
    await setAppSetting(db, 'recruiterRemoteOk', true);
    expect(ids((await log('?match=true')).rows).sort()).toEqual([archived, remote, seattle].sort());
    expect(ids((await log('?remote=true')).rows).sort()).toEqual([archived, noPay, remote].sort());
    expect(ids((await log('?pay=true')).rows)).not.toContain(noPay);
    expect(ids((await log('?inbox=true')).rows)).not.toContain(archived);
    expect(ids((await log('?q=globex')).rows)).toEqual([archived]);
    expect((await log('?q=globex')).total).toBe(4);
  });
});

describe('correcting details by hand', () => {
  it('saves the details exactly as given, gaps included, on the newest email', async () => {
    await add({ threadId: 'acme', details: details() });
    const newest = await add({ threadId: 'acme', details: details({ pay: null }) });
    const mine = details({ company: 'Acme Labs', pay: null, location: null });

    const response = await post('/api/recruiters/details', { messageId: newest, details: mine });
    expect(response.json()).toEqual({ saved: true });

    const [row] = (await log()).rows;
    // The earlier email's pay isn't filled back in: the correction is used as it is.
    expect(row).toMatchObject({ edited: true, details: mine });
    const [stored] = await db.select().from(messages).where(eq(messages.id, newest));
    expect(stored).toMatchObject({ recruiterEdited: true, recruiterStatus: 'done' });
  });

  it('refuses details that don’t fit, and email outside the log', async () => {
    const id = await add({});
    const bad = await post('/api/recruiters/details', {
      messageId: id,
      details: { ...details(), pay: { min: 1, max: 2, currency: 'dollars', period: 'year' } },
    });
    expect(bad.statusCode).toBe(400);
    const other = await add({ category: 'fyi' });
    const outside = await post('/api/recruiters/details', { messageId: other, details: details() });
    expect(outside.statusCode).toBe(404);
  });
});

describe('recruiter-match alerts', () => {
  it('alerts for inbox mail that matches, only once criteria are set', async () => {
    const id = await add({});
    const digest = async () => (await app.inject({ method: 'GET', url: '/api/digest' })).json();
    expect((await digest()).alerts).toEqual([]);

    await setAppSetting(db, 'recruiterMinPay', 200_000);
    expect((await digest()).alerts).toEqual([
      expect.objectContaining({ id, reasons: ['recruiter-match'] }),
    ]);
    // Matching mail is never suggested for clearing.
    expect((await digest()).suggested).toEqual([]);

    await setAppSetting(db, 'alertRecruiter', false);
    expect((await digest()).alerts).toEqual([]);
  });
});
