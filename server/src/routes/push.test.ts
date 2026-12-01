import { createECDH, randomBytes } from 'node:crypto';
import { http, HttpResponse } from 'msw';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { hashSessionId } from '../auth.js';
import { createDb } from '../db/client.js';
import { messages, pushDevices, sessions } from '../db/schema.js';
import { getTestDatabaseUrl } from '../env.js';
import { memoryStore } from '../push/keys.js';
import { google } from '../test/google.js';
import { resetDb } from '../test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
const APPLE = 'https://web.push.apple.com/MadeUpToken';
const app = buildApp(db, {
  requireLogin: false,
  push: { keys: memoryStore(), contact: 'mailto:email-triage@example.com' },
});

beforeEach(() => resetDb(db));
afterAll(async () => {
  await app.close();
  await close();
});

// A device's keys, made fresh, so the test notification can be encrypted.
const ecdh = createECDH('prime256v1');
const KEYS = {
  p256dh: ecdh.generateKeys().toString('base64url'),
  auth: randomBytes(16).toString('base64url'),
};
const post = (url: string, payload: object, cookie?: string) =>
  app.inject({ method: 'POST', url, payload, ...(cookie && { headers: { cookie } }) });

describe('push routes', () => {
  it('gives the same public key every time', async () => {
    const first = (await app.inject({ method: 'GET', url: '/api/push/key' })).json();
    const second = (await app.inject({ method: 'GET', url: '/api/push/key' })).json();
    expect(first.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(second).toEqual(first);
  });

  it('adds a device, listing it, and removes it', async () => {
    const added = await post('/api/push/devices', { endpoint: APPLE, keys: KEYS, name: 'iPhone' });
    expect(added.statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/api/push/devices' })).json();
    expect(list.devices).toEqual([expect.objectContaining({ endpoint: APPLE, name: 'iPhone' })]);
    await post('/api/push/devices/remove', { endpoint: APPLE });
    expect(await db.select().from(pushDevices)).toEqual([]);
  });

  it('refuses a push address that isn’t a platform’s push service', async () => {
    const response = await post('/api/push/devices', {
      endpoint: 'https://mail.tailnet.example/api/messages/archive',
      keys: KEYS,
    });
    expect(response.statusCode).toBe(400);
    expect(await db.select().from(pushDevices)).toEqual([]);
  });

  it('doesn’t notify a new device about alerts already showing', async () => {
    await db.insert(messages).values({
      id: 'm1',
      threadId: 't1',
      receivedAt: new Date(),
      inInbox: true,
      unread: true,
      category: 'needs_you',
      priority: true,
    });
    await post('/api/push/devices', { endpoint: APPLE, keys: KEYS });
    const [row] = await db.select().from(messages);
    expect(row!.pushedAt).not.toBeNull();
  });

  it('turns a device off when its sign-in ends', async () => {
    const id = 'made-up-session-id';
    await db.insert(sessions).values({
      idHash: hashSessionId(id),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await post('/api/push/devices', { endpoint: APPLE, keys: KEYS }, `et_session=${id}`);
    expect(await db.select().from(pushDevices)).toHaveLength(1);
    await db.delete(sessions);
    expect(await db.select().from(pushDevices)).toEqual([]);
  });

  it('sends a test notification to the device', async () => {
    let received = 0;
    google.use(
      http.post(APPLE, () => {
        received += 1;
        return new HttpResponse(null, { status: 201 });
      }),
    );
    await post('/api/push/devices', { endpoint: APPLE, keys: KEYS });
    expect((await post('/api/push/test', { endpoint: APPLE })).json()).toEqual({ sent: true });
    expect(received).toBe(1);
  });

  it('removes a device whose push address stopped working', async () => {
    google.use(http.post(APPLE, () => new HttpResponse(null, { status: 410 })));
    await post('/api/push/devices', { endpoint: APPLE, keys: KEYS });
    const response = await post('/api/push/test', { endpoint: APPLE });
    expect(response.statusCode).toBe(410);
    expect(await db.select().from(pushDevices)).toEqual([]);
  });
});
