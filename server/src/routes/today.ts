import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';
import { buildToday } from '../today/today.js';

const messageId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } as const;

export interface TodayOptions {
  now?: () => Date;
  /** Defaults to the Mac's own. */
  timeZone?: string;
}

/** The Today page, worked out from the inbox each time it's asked for, and dismissing alerts. */
export function registerTodayRoutes(app: FastifyInstance, db: Db, options: TodayOptions = {}) {
  const now = options.now ?? (() => new Date());

  app.get('/api/today', () => buildToday(db, now(), options.timeZone));

  app.post<{ Body: { ids: string[] } }>(
    '/api/alerts/dismiss',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              minItems: 1,
              maxItems: 1000,
              uniqueItems: true,
              items: messageId,
            },
          },
        },
      },
    },
    async (request) => {
      const dismissed = await db
        .update(messages)
        .set({ alertDismissedAt: now() })
        .where(and(inArray(messages.id, request.body.ids), eq(messages.inInbox, true)))
        .returning({ id: messages.id });
      return { dismissed: dismissed.length };
    },
  );
}
