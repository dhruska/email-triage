import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { UserError } from '../cli.js';
import { createDb } from '../db/client.js';
import { getTestDatabaseUrl } from '../env.js';
import { FakeMailbox } from '../fake-gmail/mailbox.js';
import { lazyGmail } from '../gmail/connection.js';
import { seedMailbox } from '../fake-gmail/seed.js';
import { testGmailClient, useFakeMailbox } from '../test/google.js';
import { resetDb } from '../test/reset-db.js';
import { getSyncState } from './store.js';
import { createWorker } from './worker.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');

beforeEach(async () => {
  await resetDb(db);
  const mailbox = new FakeMailbox();
  seedMailbox(mailbox, NOW);
  useFakeMailbox(mailbox);
});
afterAll(close);

describe('the worker', () => {
  it('records a problem for the app to show, then clears it once sync works', async () => {
    let signedIn = false;
    let connects = 0;
    const worker = createWorker(
      db,
      lazyGmail(async () => {
        connects += 1;
        if (!signedIn)
          throw new UserError('Email Triage isn’t signed in to Gmail.', 'NOT_SIGNED_IN');
        return testGmailClient();
      }),
      { now: () => NOW },
    );

    expect(await worker.tick()).toBeNull();
    expect(await getSyncState(db)).toMatchObject({
      problemCode: 'NOT_SIGNED_IN',
      problemMessage: 'Email Triage isn’t signed in to Gmail.',
      problemAt: NOW,
    });

    signedIn = true;
    expect((await worker.tick())?.kind).toBe('full');
    expect(await getSyncState(db)).toMatchObject({ problemCode: null, problemMessage: null });
    expect(connects).toBe(2);

    // Once connected, the connection is kept.
    await worker.tick();
    expect(connects).toBe(2);
  });

  it('never records an unexpected error’s own message, which could contain anything', async () => {
    const worker = createWorker(
      db,
      lazyGmail(async () => {
        throw new Error('Subject: something private');
      }),
    );
    await worker.tick();
    const state = await getSyncState(db);
    expect(state.problemCode).toBe('UNEXPECTED');
    expect(state.problemMessage).not.toContain('private');
  });
});
