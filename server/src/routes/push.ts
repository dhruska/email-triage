import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hashSessionId, readCookie } from '../auth.js';
import type { Db } from '../db/client.js';
import { pushDevices } from '../db/schema.js';
import { loadOrCreateVapidKeys, type SecretStore } from '../push/keys.js';
import { markCurrentAlertsPushed } from '../push/notify.js';
import { isAllowedEndpoint, sendPush } from '../push/send.js';
import { HttpError } from './http-error.js';
import { SESSION_COOKIE } from './auth.js';

/*
 * Turning push notifications on and off for a device. Each device belongs to the sign-in that
 * turned it on, so signing out turns it off. Notifications themselves are sent by the worker;
 * the only one sent from here is the test button's.
 */

export interface PushRouteOptions {
  /** Where the signing keys are kept: the Keychain, or memory against the fake Gmail. */
  keys: SecretStore;
  /** Who runs this server, for the push service. */
  contact: string;
  /** The fake push service's origin, for development and browser tests. */
  fakeOrigin?: string;
  now?: () => Date;
  fetch?: typeof fetch;
}

const base64url = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,200}$' } as const;

export function registerPushRoutes(app: FastifyInstance, db: Db, options: PushRouteOptions) {
  const now = options.now ?? (() => new Date());
  const sessionHash = (request: FastifyRequest) => {
    const id = readCookie(request.headers.cookie, SESSION_COOKIE);
    return id ? hashSessionId(id) : null;
  };

  app.get('/api/push/key', async () => ({
    publicKey: (await loadOrCreateVapidKeys(options.keys)).publicKey,
  }));

  app.get('/api/push/devices', async () => ({
    devices: await db
      .select({
        id: pushDevices.id,
        endpoint: pushDevices.endpoint,
        name: pushDevices.name,
        createdAt: pushDevices.createdAt,
        lastUsedAt: pushDevices.lastUsedAt,
      })
      .from(pushDevices)
      .orderBy(desc(pushDevices.createdAt)),
  }));

  app.post<{ Body: { endpoint: string; keys: { p256dh: string; auth: string }; name?: string } }>(
    '/api/push/devices',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['endpoint', 'keys'],
          properties: {
            endpoint: { type: 'string', maxLength: 1000 },
            keys: {
              type: 'object',
              additionalProperties: false,
              required: ['p256dh', 'auth'],
              properties: { p256dh: base64url, auth: base64url },
            },
            name: { type: 'string', maxLength: 60 },
          },
        },
      },
    },
    async (request) => {
      const { endpoint, keys, name = '' } = request.body;
      if (!isAllowedEndpoint(endpoint, options.fakeOrigin)) {
        throw new HttpError(400, 'That browser’s push service isn’t one Email Triage sends to.');
      }
      // Alerts already showing don't notify the new device: only ones from now on.
      await markCurrentAlertsPushed(db, now());
      const values = {
        p256dh: keys.p256dh,
        auth: keys.auth,
        name: name.trim(),
        sessionIdHash: sessionHash(request),
      };
      const [device] = await db
        .insert(pushDevices)
        .values({ endpoint, ...values })
        .onConflictDoUpdate({ target: pushDevices.endpoint, set: values })
        .returning({ id: pushDevices.id });
      return { id: device!.id };
    },
  );

  app.post<{ Body: { endpoint: string } }>(
    '/api/push/devices/remove',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['endpoint'],
          properties: { endpoint: { type: 'string', maxLength: 1000 } },
        },
      },
    },
    async (request) => {
      await db.delete(pushDevices).where(eq(pushDevices.endpoint, request.body.endpoint));
      return { removed: true };
    },
  );

  app.post<{ Body: { endpoint: string } }>(
    '/api/push/test',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['endpoint'],
          properties: { endpoint: { type: 'string', maxLength: 1000 } },
        },
      },
    },
    async (request) => {
      const [device] = await db
        .select()
        .from(pushDevices)
        .where(eq(pushDevices.endpoint, request.body.endpoint));
      if (!device) throw new HttpError(404, 'Notifications aren’t on for this device.');
      const result = await sendPush(
        device,
        { title: 'Notifications are on', body: 'Priority alerts will appear like this.', url: '/' },
        {
          keys: await loadOrCreateVapidKeys(options.keys),
          contact: options.contact,
          fakeOrigin: options.fakeOrigin,
          fetch: options.fetch,
        },
      );
      if (result === 'gone') {
        await db.delete(pushDevices).where(eq(pushDevices.id, device.id));
        throw new HttpError(
          410,
          'This device’s push address stopped working. Turn notifications on again.',
        );
      }
      if (result === 'failed') {
        throw new HttpError(502, 'The push service didn’t accept the test. Try again in a minute.');
      }
      await db.update(pushDevices).set({ lastUsedAt: now() }).where(eq(pushDevices.id, device.id));
      return { sent: true };
    },
  );
}
