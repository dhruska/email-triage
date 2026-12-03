import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { UserError } from '../cli.js';
import { createDb } from '../db/client.js';
import { getTestDatabaseUrl } from '../env.js';
import type { Commit, Updater, UpdateStatus } from '../update/updater.js';

const { db, close } = createDb(getTestDatabaseUrl());
afterAll(close);

const current: Commit = { commit: 'aaa1111', date: '2026-12-01T10:00:00Z', title: 'Old' };
const newer: Commit = { commit: 'bbb2222', date: '2026-12-03T10:00:00Z', title: 'New' };

/** An updater whose answers each test sets, recording whether it was started. */
function fakeUpdater(overrides: Partial<Updater> = {}) {
  const started: number[] = [];
  const updater: Updater = {
    available: true,
    logPath: '~/Library/Logs/EmailTriage/com.example.updater.log',
    current: async () => current,
    pending: async () => [newer],
    check: async () => [newer],
    status: async () => null,
    running: async () => false,
    start: async () => {
      started.push(Date.now());
    },
    ...overrides,
  };
  return { updater, started };
}

function appWith(updater: Updater) {
  return buildApp(db, { requireLogin: false, updater });
}

describe('GET /api/update', () => {
  it('shows the running version and the last update’s progress', async () => {
    const status: UpdateStatus = {
      state: 'succeeded',
      step: 'start',
      from: 'aaa1111',
      to: 'bbb2222',
      startedAt: '2026-12-03T10:00:00Z',
      finishedAt: '2026-12-03T10:02:00Z',
      onPreviousVersion: false,
    };
    const app = appWith(fakeUpdater({ status: async () => status }).updater);
    const response = await app.inject({ method: 'GET', url: '/api/update' });
    expect(response.json()).toEqual({
      available: true,
      logPath: '~/Library/Logs/EmailTriage/com.example.updater.log',
      current,
      running: false,
      status,
    });
    await app.close();
  });
});

describe('POST /api/update/check', () => {
  it('lists what’s new on GitHub', async () => {
    const app = appWith(fakeUpdater().updater);
    const response = await app.inject({ method: 'POST', url: '/api/update/check' });
    expect(response.json()).toEqual({ current, pending: [newer] });
    await app.close();
  });

  it('explains a problem reaching GitHub', async () => {
    const app = appWith(
      fakeUpdater({
        check: async () => {
          throw new UserError('Can’t get updates from GitHub: Could not resolve host');
        },
      }).updater,
    );
    const response = await app.inject({ method: 'POST', url: '/api/update/check' });
    expect(response.statusCode).toBe(502);
    expect(response.json().message).toBe('Can’t get updates from GitHub: Could not resolve host');
    await app.close();
  });

  it('refuses when developing, where there’s no update job', async () => {
    const app = appWith(fakeUpdater({ available: false }).updater);
    const response = await app.inject({ method: 'POST', url: '/api/update/check' });
    expect(response.statusCode).toBe(409);
    expect(response.json().message).toMatch(/only on the always-on Mac/);
    await app.close();
  });
});

describe('POST /api/update/start', () => {
  it('starts the update and says when it asked, to the second', async () => {
    const { updater, started } = fakeUpdater();
    const app = appWith(updater);
    const response = await app.inject({ method: 'POST', url: '/api/update/start' });
    expect(response.statusCode).toBe(200);
    expect(response.json().requestedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
    expect(started).toHaveLength(1);
    await app.close();
  });

  it('won’t start a second update while one is running', async () => {
    const { updater, started } = fakeUpdater({ running: async () => true });
    const app = appWith(updater);
    const response = await app.inject({ method: 'POST', url: '/api/update/start' });
    expect(response.statusCode).toBe(409);
    expect(response.json().message).toBe('An update is already running.');
    expect(started).toEqual([]);
    await app.close();
  });

  it('won’t start when there’s nothing new', async () => {
    const { updater, started } = fakeUpdater({ pending: async () => [] });
    const app = appWith(updater);
    const response = await app.inject({ method: 'POST', url: '/api/update/start' });
    expect(response.statusCode).toBe(409);
    expect(started).toEqual([]);
    await app.close();
  });

  it('refuses when developing, where there’s no update job', async () => {
    const { updater, started } = fakeUpdater({ available: false });
    const app = appWith(updater);
    const response = await app.inject({ method: 'POST', url: '/api/update/start' });
    expect(response.statusCode).toBe(409);
    expect(started).toEqual([]);
    await app.close();
  });
});
