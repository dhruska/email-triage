import { and, countDistinct, desc, eq, inArray, isNull } from 'drizzle-orm';
import { sourceThreadId } from '../ask/store.js';
import type { FastifyInstance } from 'fastify';
import { CATEGORIES } from '../categories.js';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';
import type { GmailClient } from '../gmail/api.js';
import type { LazyGmail } from '../gmail/connection.js';
import { inboxSenders, inboxWhere, senderAddress } from '../messages/senders.js';
import { summaryColumns, toSummary } from '../messages/summary.js';
import { setCategoryByHand } from '../sync/store.js';
import { HttpError } from './http-error.js';
import { withGmail as gmailCall } from './with-gmail.js';

const UNSORTED = 'unsorted';
/** Which part of the inbox to list. */
const inboxFilter = {
  category: { type: 'string', enum: [...CATEGORIES, UNSORTED] },
  kept: { type: 'boolean' },
} as const;
const messageId = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } as const;
const idList = {
  type: 'object',
  additionalProperties: false,
  required: ['ids'],
  properties: {
    ids: { type: 'array', minItems: 1, maxItems: 1000, uniqueItems: true, items: messageId },
  },
} as const;

export function registerMessageRoutes(app: FastifyInstance, db: Db, gmail: LazyGmail) {
  const withGmail = <T>(work: (client: GmailClient) => Promise<T>) => gmailCall(gmail, work);
  /** The conversations these emails belong to. */
  const threadsOf = (ids: string[]) =>
    db.select({ threadId: messages.threadId }).from(messages).where(inArray(messages.id, ids));

  app.get<{
    Querystring: { category?: string; kept?: boolean; sender?: string; limit?: number };
  }>(
    '/api/messages',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ...inboxFilter,
            sender: { type: 'string', maxLength: 320 },
            limit: { type: 'integer', minimum: 1, maximum: 1000, default: 500 },
          },
        },
      },
    },
    async (request) => {
      const { category, kept, sender, limit } = request.query;
      const where = and(
        inboxWhere({ category, kept }),
        sender === undefined ? undefined : eq(senderAddress, sender.toLowerCase()),
      );

      const [rows, counts] = await Promise.all([
        db
          .select(summaryColumns)
          .from(messages)
          .where(where)
          .orderBy(desc(messages.receivedAt))
          .limit(limit ?? 500),
        // Counted by conversation, as Gmail does.
        db
          .select({ category: messages.category, count: countDistinct(messages.threadId) })
          .from(messages)
          .where(eq(messages.inInbox, true))
          .groupBy(messages.category),
      ]);
      return {
        messages: rows.map(toSummary),
        counts: Object.fromEntries(counts.map((c) => [c.category ?? UNSORTED, c.count])),
      };
    },
  );

  app.get<{ Querystring: { category?: string; kept?: boolean } }>(
    '/api/messages/senders',
    {
      schema: {
        querystring: { type: 'object', additionalProperties: false, properties: inboxFilter },
      },
    },
    async (request) => ({ senders: await inboxSenders(db, request.query) }),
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

  /**
   * Keeps conversations in the inbox: Today stops suggesting them for clearing. Covers every inbox
   * email of each conversation; Gmail doesn't change. Returns the emails kept, for Undo.
   */
  app.post<{ Body: { ids: string[] } }>(
    '/api/messages/keep',
    { schema: { body: idList } },
    async (request) => {
      const kept = await db
        .update(messages)
        .set({ keptAt: new Date() })
        .where(
          and(
            eq(messages.inInbox, true),
            isNull(messages.keptAt),
            inArray(messages.threadId, threadsOf(request.body.ids)),
          ),
        )
        .returning({ id: messages.id });
      return { kept: kept.map((row) => row.id) };
    },
  );

  /** Stops keeping these emails, so Today may suggest clearing them again. Also Keep's Undo. */
  app.post<{ Body: { ids: string[] } }>(
    '/api/messages/unkeep',
    { schema: { body: idList } },
    async (request) => {
      const unkept = await db
        .update(messages)
        .set({ keptAt: null })
        .where(inArray(messages.id, request.body.ids))
        .returning({ id: messages.id });
      return { unkept: unkept.length };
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
    '/api/messages/:id/thread',
    { schema: { params: { type: 'object', required: ['id'], properties: { id: messageId } } } },
    async (request, reply) => {
      const { id } = request.params;
      const [row] = await db
        .select({ threadId: messages.threadId })
        .from(messages)
        .where(eq(messages.id, id));
      // Mail found by Ask may never have reached the inbox; its answer knows the conversation.
      const threadId = row?.threadId ?? (await sourceThreadId(db, id));
      if (!threadId) throw new HttpError(404, 'That email is no longer in Email Triage.');
      const thread = await withGmail((client) => client.threadContent(threadId));
      if (!thread || !thread.some((email) => email.id === id)) {
        throw new HttpError(404, 'That email is no longer in Gmail.');
      }

      // Opening a conversation marks it read in Gmail, as the Gmail app does.
      const unread = thread.filter((email) => email.labelIds.includes('UNREAD')).map((e) => e.id);
      if (unread.length > 0) {
        await withGmail((client) => client.markRead(unread));
        await db.update(messages).set({ unread: false }).where(inArray(messages.id, unread));
      }
      // Email content is never cached by the browser or anything in between.
      reply.header('cache-control', 'no-store');
      return {
        threadId,
        emails: thread.map(({ labelIds, ...email }) => ({
          ...email,
          unread: labelIds.includes('UNREAD'),
          inInbox: labelIds.includes('INBOX'),
          sent: labelIds.includes('SENT'),
        })),
      };
    },
  );
}
