import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { CATEGORIES } from '../categories.js';
import { UserError } from '../cli.js';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';
import type { GmailClient } from '../gmail/api.js';
import { RECONNECT_CODES, type LazyGmail } from '../gmail/connection.js';
import { setCategoryByHand } from '../sync/store.js';
import { HttpError } from './http-error.js';

const UNSORTED = 'unsorted';
const messageId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } as const;
const idList = {
  type: 'object',
  additionalProperties: false,
  required: ['ids'],
  properties: {
    ids: { type: 'array', minItems: 1, maxItems: 1000, uniqueItems: true, items: messageId },
  },
} as const;

/** The columns the inbox shows. Snippets are Gmail's; bodies are never stored. */
const listColumns = {
  id: messages.id,
  threadId: messages.threadId,
  fromName: messages.fromName,
  fromAddress: messages.fromAddress,
  subject: messages.subject,
  snippet: messages.snippet,
  receivedAt: messages.receivedAt,
  unread: messages.unread,
  category: messages.category,
  categoryRule: messages.categoryRule,
  categorySetBy: messages.categorySetBy,
  hasUnsubscribe: messages.listUnsubscribe,
  summary: messages.summary,
  modelCategory: messages.modelCategory,
  confidence: messages.confidence,
  priority: messages.priority,
  deadline: messages.deadline,
};

export function registerMessageRoutes(app: FastifyInstance, db: Db, gmail: LazyGmail) {
  /** Runs a Gmail call, turning problems such as an expired sign-in into a clear 503. */
  async function withGmail<T>(work: (client: GmailClient) => Promise<T>): Promise<T> {
    try {
      return await work(await gmail.get());
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      if (error.code && RECONNECT_CODES.has(error.code)) gmail.reset();
      throw new HttpError(503, error.message, error.code ?? 'GMAIL');
    }
  }

  app.get<{ Querystring: { category?: string; limit?: number } }>(
    '/api/messages',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            category: { type: 'string', enum: [...CATEGORIES, UNSORTED] },
            limit: { type: 'integer', minimum: 1, maximum: 1000, default: 500 },
          },
        },
      },
    },
    async (request) => {
      const { category, limit } = request.query;
      const inInbox = eq(messages.inInbox, true);
      const where =
        category === undefined
          ? inInbox
          : and(
              inInbox,
              category === UNSORTED ? isNull(messages.category) : eq(messages.category, category),
            );

      const [rows, counts] = await Promise.all([
        db
          .select(listColumns)
          .from(messages)
          .where(where)
          .orderBy(desc(messages.receivedAt))
          .limit(limit ?? 500),
        db
          .select({ category: messages.category, count: count() })
          .from(messages)
          .where(inInbox)
          .groupBy(messages.category),
      ]);
      return {
        messages: rows.map(({ hasUnsubscribe, ...row }) => ({
          ...row,
          hasUnsubscribe: hasUnsubscribe !== null,
        })),
        counts: Object.fromEntries(counts.map((c) => [c.category ?? UNSORTED, c.count])),
      };
    },
  );

  app.post<{ Body: { ids: string[] } }>(
    '/api/messages/archive',
    { schema: { body: idList } },
    async (request) => {
      const { ids } = request.body;
      await withGmail((client) => client.archive(ids));
      await db
        .update(messages)
        .set({ inInbox: false, leftInboxAt: new Date() })
        .where(inArray(messages.id, ids));
      return { archived: ids.length };
    },
  );

  app.post<{ Body: { ids: string[] } }>(
    '/api/messages/unarchive',
    { schema: { body: idList } },
    async (request) => {
      const { ids } = request.body;
      await withGmail((client) => client.unarchive(ids));
      await db
        .update(messages)
        .set({ inInbox: true, leftInboxAt: null })
        .where(inArray(messages.id, ids));
      return { unarchived: ids.length };
    },
  );

  app.post<{ Body: { ids: string[]; category: string | null } }>(
    '/api/messages/category',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ids', 'category'],
          properties: {
            ids: idList.properties.ids,
            category: { anyOf: [{ type: 'string', enum: [...CATEGORIES] }, { type: 'null' }] },
          },
        },
      },
    },
    async (request) => {
      await setCategoryByHand(db, request.body.ids, request.body.category);
      return { updated: request.body.ids.length };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/messages/:id',
    { schema: { params: { type: 'object', required: ['id'], properties: { id: messageId } } } },
    async (request, reply) => {
      const { id } = request.params;
      const content = await withGmail((client) => client.messageContent(id));
      if (!content) throw new HttpError(404, 'That email is no longer in Gmail.');

      // Opening an email marks it read in Gmail, as the Gmail app does.
      const [row] = await db
        .select({ unread: messages.unread })
        .from(messages)
        .where(eq(messages.id, id));
      if (row?.unread !== false) {
        await withGmail((client) => client.markRead([id]));
        await db.update(messages).set({ unread: false }).where(eq(messages.id, id));
      }
      // Email content is never cached by the browser or anything in between.
      reply.header('cache-control', 'no-store');
      return content;
    },
  );
}
