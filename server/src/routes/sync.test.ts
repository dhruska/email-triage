import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDb } from '../db/client.js';
import { getTestDatabaseUrl } from '../env.js';
import { messages } from '../db/schema.js';
import { updateSyncState } from '../sync/store.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const app = buildApp(db, { requireLogin: false });

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

describe('GET /api/sync', () => {
  it('says nothing has synced yet on a new install', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/sync' });
    expect(response.json()).toMatchObject({
      account: null,
      firstSyncDone: false,
      backfill: { total: 0, done: 0 },
      problem: null,
    });
  });

  it('shows progress and the current problem', async () => {
    await updateSyncState(db, {
      account: 'you@example.com',
      backfillTotal: 120,
      backfillDone: 45,
      problemCode: 'SIGN_IN_EXPIRED',
      problemMessage: 'Sign in again.',
      problemAt: new Date('2026-12-01T12:00:00Z'),
    });
    expect((await app.inject({ method: 'GET', url: '/api/sync' })).json()).toMatchObject({
      account: 'you@example.com',
      backfill: { total: 120, done: 45 },
      problem: {
        code: 'SIGN_IN_EXPIRED',
        message: 'Sign in again.',
        at: '2026-12-01T12:00:00.000Z',
      },
    });
  });

  it('shows how much mail is waiting for the local model, and any problem with it', async () => {
    await db.insert(messages).values([
      {
        id: 'w1',
        threadId: 't',
        receivedAt: new Date(),
        inInbox: true,
        unread: true,
        classifyStatus: 'pending',
      },
      {
        id: 'w2',
        threadId: 't',
        receivedAt: new Date(),
        inInbox: true,
        unread: true,
        classifyStatus: 'done',
      },
      {
        id: 'w3',
        threadId: 't',
        receivedAt: new Date(),
        inInbox: false,
        unread: true,
        classifyStatus: 'pending',
      },
    ]);
    await updateSyncState(db, {
      modelProblemCode: 'MODEL_OFFLINE',
      modelProblemMessage: 'The local model isn’t running.',
      modelProblemAt: new Date('2026-12-01T12:00:00Z'),
    });
    expect((await app.inject({ method: 'GET', url: '/api/sync' })).json().model).toEqual({
      waiting: 1,
      ready: null,
      checkedAt: null,
      problem: {
        code: 'MODEL_OFFLINE',
        message: 'The local model isn’t running.',
        at: '2026-12-01T12:00:00.000Z',
      },
    });
  });
});
