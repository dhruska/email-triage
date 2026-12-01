import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { updateSyncState } from '../sync/store.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const app = buildApp(db, { requireLogin: false });

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

const save = (payload: object) => app.inject({ method: 'POST', url: '/api/settings', payload });

describe('settings', () => {
  it('shows the settings and the model’s status', async () => {
    await updateSyncState(db, {
      modelReady: 'qwen3.6:35b',
      modelCheckedAt: new Date('2026-12-01T12:00:00Z'),
    });
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).toEqual({
      model: 'qwen3.6:35b',
      confidenceThreshold: 0.7,
      retentionMonths: 12,
      digestMorning: '07:00',
      digestEvening: '18:00',
      alertVip: true,
      alertSecurity: true,
      alertBills: true,
      alertPriority: true,
      billDueDays: 3,
      alertRecruiter: true,
      recruiterMinPay: null,
      recruiterCurrency: 'USD',
      recruiterLocations: [],
      recruiterRemoteOk: false,
      pushVip: true,
      pushSecurity: true,
      pushBills: true,
      pushPriority: true,
      pushRecruiter: true,
      quietHours: false,
      quietStart: '22:00',
      quietEnd: '07:00',
      modelStatus: { ready: 'qwen3.6:35b', checkedAt: '2026-12-01T12:00:00.000Z', problem: null },
    });
  });

  it('saves changes', async () => {
    const response = await save({ model: 'qwen3:8b', retentionMonths: 6 });
    expect(response.json()).toMatchObject({
      model: 'qwen3:8b',
      retentionMonths: 6,
      confidenceThreshold: 0.7,
    });
  });

  it('refuses a bad value without saving anything', async () => {
    const response = await save({ model: 'qwen3:8b', confidenceThreshold: 2 });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/between 0.5 and 0.95/);
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json().model).toBe(
      'qwen3.6:35b',
    );
  });

  it('saves the digest times and alert switches', async () => {
    const response = await save({
      digestMorning: '06:30',
      digestEvening: '20:00',
      alertBills: false,
      billDueDays: 5,
    });
    expect(response.json()).toMatchObject({
      digestMorning: '06:30',
      digestEvening: '20:00',
      alertBills: false,
      billDueDays: 5,
    });
  });

  it('saves the recruiter criteria, tidying the places', async () => {
    const response = await save({
      recruiterMinPay: 180000,
      recruiterCurrency: ' eur ',
      recruiterLocations: [' Seattle ', '', 'Seattle', 'Pacific time'],
      recruiterRemoteOk: true,
    });
    expect(response.json()).toMatchObject({
      recruiterMinPay: 180000,
      recruiterCurrency: 'EUR',
      recruiterLocations: ['Seattle', 'Pacific time'],
      recruiterRemoteOk: true,
    });
    expect((await save({ recruiterMinPay: null })).json().recruiterMinPay).toBeNull();
  });

  it('refuses an evening digest earlier than the morning one', async () => {
    const response = await save({ digestEvening: '06:00' });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/morning digest has to come before/);
    await save({ digestMorning: '05:00', digestEvening: '06:00' });
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).json()).toMatchObject({
      digestMorning: '05:00',
      digestEvening: '06:00',
    });
  });

  it('sorts stored mail again when the threshold changes', async () => {
    await db.insert(messages).values({
      id: 'm1',
      threadId: 't1',
      receivedAt: new Date(),
      inInbox: true,
      unread: false,
      modelCategory: 'recruiter',
      confidence: 0.6,
      classifyStatus: 'done',
    });
    await save({ confidenceThreshold: 0.55 });
    const [row] = await db.select().from(messages);
    expect(row).toMatchObject({ category: 'recruiter', categorySetBy: 'model' });
  });
});
