import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { setAppSetting } from '../settings.js';
import { resetDb } from '../test/reset-db.js';
import { clearOldText, monthsBefore } from './retention.js';

const { db, close } = createDb(getTestDatabaseUrl());
const NOW = new Date('2026-12-01T12:00:00Z');
beforeEach(() => resetDb(db));
afterAll(close);

const add = (id: string, inInbox: boolean, leftInboxAt: Date | null) =>
  db.insert(messages).values({
    id,
    threadId: id,
    subject: `Subject ${id}`,
    fromAddress: 'pat@acme.example',
    snippet: 'Your code is 000000',
    summary: 'A made-up summary.',
    category: 'security',
    receivedAt: new Date('2025-01-01T00:00:00Z'),
    inInbox,
    unread: false,
    leftInboxAt,
  });

describe('clearing old text', () => {
  it('clears the summary and snippet of mail out of the inbox past the retention period', async () => {
    await add('old', false, new Date('2025-11-30T00:00:00Z'));
    await add('recent', false, new Date('2026-06-01T00:00:00Z'));
    await add('inbox', true, null);

    expect(await clearOldText(db, NOW)).toBe(1);

    const rows = new Map((await db.select().from(messages)).map((row) => [row.id, row]));
    expect(rows.get('old')).toMatchObject({
      summary: null,
      snippet: '',
      subject: 'Subject old',
      fromAddress: 'pat@acme.example',
      category: 'security',
    });
    expect(rows.get('recent')).toMatchObject({ summary: 'A made-up summary.' });
    expect(rows.get('inbox')).toMatchObject({ summary: 'A made-up summary.' });
    // Running again finds nothing left to clear.
    expect(await clearOldText(db, NOW)).toBe(0);
  });

  it('uses the retention setting', async () => {
    await setAppSetting(db, 'retentionMonths', 3);
    await add('four-months', false, new Date('2026-08-01T00:00:00Z'));
    expect(await clearOldText(db, NOW)).toBe(1);
  });

  it('counts months on the calendar', () => {
    expect(monthsBefore(NOW, 12)).toEqual(new Date('2025-12-01T12:00:00Z'));
    expect(monthsBefore(NOW, 1)).toEqual(new Date('2026-11-01T12:00:00Z'));
  });
});
