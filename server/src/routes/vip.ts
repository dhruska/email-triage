import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { vipSenders } from '../db/schema.js';
import { SENDER_PATTERN } from '../rules/rules.js';
import { resortStoredMessages } from '../sync/store.js';
import { HttpError } from './http-error.js';

/** VIP senders: their mail always goes to Needs you and raises an alert. Empty by default. */
export function registerVipRoutes(app: FastifyInstance, db: Db) {
  const matchBody = {
    type: 'object',
    additionalProperties: false,
    required: ['match'],
    properties: { match: { type: 'string', minLength: 1, maxLength: 320 } },
  } as const;

  app.get('/api/vip-senders', async () => ({
    vipSenders: await db
      .select({ match: vipSenders.match, createdAt: vipSenders.createdAt })
      .from(vipSenders)
      .orderBy(desc(vipSenders.createdAt)),
  }));

  app.post<{ Body: { match: string } }>(
    '/api/vip-senders',
    { schema: { body: matchBody } },
    async (request) => {
      const match = request.body.match.trim().toLowerCase();
      if (!SENDER_PATTERN.test(match)) {
        throw new HttpError(400, 'Enter an email address, or a domain written as @example.com.');
      }
      await db.insert(vipSenders).values({ match }).onConflictDoNothing();
      // Stored mail from this sender moves to Needs you now, except anything placed by hand.
      return { moved: await resortStoredMessages(db) };
    },
  );

  app.post<{ Body: { match: string } }>(
    '/api/vip-senders/remove',
    { schema: { body: matchBody } },
    async (request) => {
      await db.delete(vipSenders).where(eq(vipSenders.match, request.body.match));
      return { moved: await resortStoredMessages(db) };
    },
  );
}
