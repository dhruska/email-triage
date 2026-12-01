import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { CATEGORIES } from '../categories.js';
import type { Db } from '../db/client.js';
import { learnedExamples, messages, senderRules } from '../db/schema.js';
import { resortStoredMessages } from '../sync/store.js';
import { HttpError } from './http-error.js';

/*
 * What the app learns from the user's corrections: "always put this sender's mail here" (a sender
 * rule) and "learn from this email" (an example for the model). Examples hold the sender, subject
 * and Gmail's snippet only, never the body. Both can be removed in Settings.
 */

/** An address (pat@acme.example) or a whole domain (@acme.example). */
const SENDER = /^(?:[^\s@]+@|@)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const messageId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } as const;

export function registerLearningRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/learned', async () => {
    const [rules, examples] = await Promise.all([
      db.select().from(senderRules).orderBy(desc(senderRules.createdAt)),
      db.select().from(learnedExamples).orderBy(desc(learnedExamples.createdAt)),
    ]);
    return {
      senderRules: rules,
      examples: examples.map(({ id, fromName, fromAddress, subject, category, createdAt }) => ({
        id,
        fromName,
        fromAddress,
        subject,
        category,
        createdAt,
      })),
    };
  });

  app.post<{ Body: { match: string; category: string } }>(
    '/api/sender-rules',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['match', 'category'],
          properties: {
            match: { type: 'string', minLength: 3, maxLength: 320 },
            category: { type: 'string', enum: [...CATEGORIES] },
          },
        },
      },
    },
    async (request) => {
      const match = request.body.match.trim().toLowerCase();
      if (!SENDER.test(match)) {
        throw new HttpError(400, 'Enter an email address, or a domain written as @example.com.');
      }
      const { category } = request.body;
      await db
        .insert(senderRules)
        .values({ match, category })
        .onConflictDoUpdate({ target: senderRules.match, set: { category } });
      // Stored mail from this sender moves now, except anything placed by hand.
      return { moved: await resortStoredMessages(db) };
    },
  );

  app.post<{ Body: { match: string } }>(
    '/api/sender-rules/remove',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['match'],
          properties: { match: { type: 'string', minLength: 1, maxLength: 320 } },
        },
      },
    },
    async (request) => {
      await db.delete(senderRules).where(eq(senderRules.match, request.body.match));
      return { moved: await resortStoredMessages(db) };
    },
  );

  app.post<{ Body: { messageId: string } }>(
    '/api/examples',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['messageId'],
          properties: { messageId },
        },
      },
    },
    async (request) => {
      const [row] = await db.select().from(messages).where(eq(messages.id, request.body.messageId));
      if (!row) throw new HttpError(404, 'That email isn’t in Email Triage any more.');
      if (!row.category) throw new HttpError(400, 'Choose a category for the email first.');
      const example = {
        messageId: row.id,
        fromName: row.fromName,
        fromAddress: row.fromAddress,
        subject: row.subject,
        snippet: row.snippet,
        category: row.category,
      };
      await db
        .insert(learnedExamples)
        .values(example)
        .onConflictDoUpdate({
          target: learnedExamples.messageId,
          set: { category: row.category, createdAt: new Date() },
        });
      return { saved: true };
    },
  );

  app.post<{ Body: { id: number } }>(
    '/api/examples/remove',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['id'],
          properties: { id: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async (request) => {
      await db.delete(learnedExamples).where(eq(learnedExamples.id, request.body.id));
      return { removed: true };
    },
  );
}
