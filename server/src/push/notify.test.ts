import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { messages, pushDevices, vipSenders } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { setAppSetting } from '../settings.js';
import { resetDb } from '../test/reset-db.js';
import { markCurrentAlertsPushed, notifyNewAlerts } from './notify.js';
import type { PushDevice, PushMessage, PushResult } from './send.js';

const { db, close } = createDb(getTestDatabaseUrl());
const ZONE = 'America/New_York';
// 10:00 on Tuesday 1 December in New York.
const NOW = new Date('2026-12-01T15:00:00Z');

let sent: Array<{ endpoint: string; message: PushMessage }> = [];
let answer: PushResult = 'sent';
const send = async (device: PushDevice, message: PushMessage) => {
  sent.push({ endpoint: device.endpoint, message });
  return answer;
};
const notify = (now = NOW) => notifyNewAlerts(db, { send, now, timeZone: ZONE });

beforeEach(async () => {
  await resetDb(db);
  sent = [];
  answer = 'sent';
});
afterAll(() => close());

let next = 0;
async function add(values: Partial<typeof messages.$inferInsert>) {
  next += 1;
  const id = `n${next}`;
  await db.insert(messages).values({
    id,
    threadId: id,
    fromName: 'Jordan Lee',
    fromAddress: 'jordan@acme.example',
    subject: 'Secret plans for Saturday',
    receivedAt: new Date(Date.UTC(2026, 11, 1, 12, next)),
    inInbox: true,
    unread: true,
    category: 'needs_you',
    ...values,
  });
  return id;
}
const addDevice = (endpoint = 'https://web.push.apple.com/a') =>
  db.insert(pushDevices).values({ endpoint, p256dh: 'k', auth: 'a', name: 'iPhone' });

describe('notifyNewAlerts', () => {
  it('does nothing without a device', async () => {
    await add({ priority: true });
    expect(await notify()).toEqual({ notified: 0, held: false });
    expect(sent).toEqual([]);
  });

  it('says why and who from, never the subject, and opens the email', async () => {
    await addDevice();
    await db.insert(vipSenders).values({ match: 'jordan@acme.example' });
    const id = await add({});
    expect(await notify()).toEqual({ notified: 1, held: false });
    expect(sent).toEqual([
      {
        endpoint: 'https://web.push.apple.com/a',
        message: { title: 'VIP · Jordan Lee', url: `/m/${id}`, tag: `alert-${id}` },
      },
    ]);
    expect(JSON.stringify(sent)).not.toContain('Secret');
  });

  it('notifies each email once', async () => {
    await addDevice();
    await add({ priority: true });
    await notify();
    await notify();
    expect(sent).toHaveLength(1);
  });

  it('names the day a bill is due', async () => {
    await addDevice();
    await add({ category: 'bills', deadline: '2026-12-03', fromName: 'City Water' });
    await notify();
    expect(sent[0]!.message.title).toBe('Bill due Thu · City Water');
  });

  it('sends one notification when several alerts arrive at once', async () => {
    await addDevice();
    for (const name of ['Ana', 'Ben', 'Cat', 'Dev']) await add({ priority: true, fromName: name });
    expect(await notify()).toEqual({ notified: 4, held: false });
    expect(sent).toEqual([
      {
        endpoint: 'https://web.push.apple.com/a',
        message: {
          title: '4 Priority alerts',
          body: 'From Dev, Cat, Ben and 1 more',
          url: '/',
          tag: 'priority-summary',
        },
      },
    ]);
  });

  it('holds alerts during quiet hours and sends them when they end', async () => {
    await addDevice();
    await setAppSetting(db, 'quietHours', true);
    await setAppSetting(db, 'quietStart', '22:00');
    await setAppSetting(db, 'quietEnd', '07:00');
    await add({ priority: true });
    // 02:00 in New York.
    expect(await notify(new Date('2026-12-02T07:00:00Z'))).toEqual({ notified: 0, held: true });
    expect(sent).toEqual([]);
    // 07:00.
    expect((await notify(new Date('2026-12-02T12:00:00Z'))).notified).toBe(1);
  });

  it('skips kinds turned off for notifications, without sending them later', async () => {
    await addDevice();
    await setAppSetting(db, 'pushPriority', false);
    await add({ priority: true });
    expect(await notify()).toEqual({ notified: 0, held: false });
    await setAppSetting(db, 'pushPriority', true);
    await notify();
    expect(sent).toEqual([]);
  });

  it('forgets a device the push service no longer knows', async () => {
    await addDevice();
    await add({ priority: true });
    answer = 'gone';
    await notify();
    expect(await db.select().from(pushDevices)).toEqual([]);
  });

  it('doesn’t notify for alerts already showing when a device is added', async () => {
    await add({ priority: true });
    await markCurrentAlertsPushed(db, NOW, ZONE);
    await addDevice();
    await notify();
    expect(sent).toEqual([]);
    await add({ priority: true });
    await notify();
    expect(sent).toHaveLength(1);
  });
});
