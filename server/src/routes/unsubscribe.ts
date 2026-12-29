import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { messages, unsubscribeSenders } from '../db/schema.js';
import type { LazyGmail } from '../gmail/connection.js';
import { checkOneClickSignature } from '../unsubscribe/dkim.js';
import { parseUnsubscribe, type UnsubscribeOptions } from '../unsubscribe/header.js';
import { oneClickUnsubscribe, OneClickError } from '../unsubscribe/one-click.js';
import { buildQueue, decide, senderStats, SNOOZE_DAYS } from '../unsubscribe/queue.js';
import { HttpError } from './http-error.js';
import { withGmail } from './with-gmail.js';

/*
 * The unsubscribe queue. Nothing is unsubscribed without a tap. One-click requests go only
 * through unsubscribe/one-click.ts, and only after Gmail confirms the email is really from the
 * sender. Otherwise the sender's link or address is shown for the user to act on: the app never
 * sends mail. Unsubscribing also archives the sender's mail in the inbox.
 */

export interface UnsubscribeRouteOptions {
  now?: () => Date;
  /** Sends a one-click request; the fake Gmail replaces it so tests never reach the internet. */
  oneClick?: (link: string) => Promise<void>;
}

const DAY = 24 * 60 * 60 * 1000;

const addressBody = {
  type: 'object',
  additionalProperties: false,
  required: ['address'],
  properties: { address: { type: 'string', minLength: 3, maxLength: 320 } },
} as const;

/** What to show when the app won't, or can't, unsubscribe by itself. */
function manual(
  options: UnsubscribeOptions,
  reason: string | null,
  blockedHost: string | null = null,
) {
  return {
    status: 'manual' as const,
    reason,
    blockedHost,
    link: options.link,
    mailto: options.mailto,
  };
}

const UNVERIFIED =
  'Gmail couldn’t confirm this email came from the sender, so Email Triage won’t unsubscribe for you.';

export function registerUnsubscribeRoutes(
  app: FastifyInstance,
  db: Db,
  gmail: LazyGmail,
  options: UnsubscribeRouteOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const oneClick = options.oneClick ?? ((link: string) => oneClickUnsubscribe(link));

  /** Archives the sender's mail still in the inbox, returning the IDs for Undo. */
  async function archiveSenderMail(address: string): Promise<string[]> {
    const rows = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.inInbox, true), sql`lower(${messages.fromAddress}) = ${address}`));
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    await withGmail(gmail, (client) => client.archive(ids));
    await db
      .update(messages)
      .set({ inInbox: false, leftInboxAt: now() })
      .where(inArray(messages.id, ids));
    return ids;
  }

  async function statsFor(address: string) {
    const [stats] = await senderStats(db, now(), address);
    if (!stats) throw new HttpError(404, 'Email Triage has no recent mail from that sender.');
    return stats;
  }

  app.get('/api/unsubscribe', () => buildQueue(db, now()));

  app.post<{ Body: { address: string } }>(
    '/api/unsubscribe',
    { schema: { body: addressBody } },
    async (request) => {
      const address = request.body.address.trim().toLowerCase();
      const stats = await statsFor(address);
      const stored = parseUnsubscribe(stats.listUnsubscribe, stats.listUnsubscribePost);
      if (!stored.oneClick) return manual(stored, null);

      // Checked live, just before use: the headers as Gmail has them now, and its DKIM verdict.
      const live = await withGmail(gmail, (client) => client.unsubscribeHeaders(stats.newestId));
      if (!live) return manual(stored, null);
      const options = parseUnsubscribe(live.listUnsubscribe, live.listUnsubscribePost);
      if (!options.oneClick || !options.link || live.fromAddress.toLowerCase() !== address) {
        return manual(options, null);
      }
      if (!checkOneClickSignature(live).ok) return manual(options, UNVERIFIED);

      try {
        await oneClick(options.link);
      } catch (error) {
        if (error instanceof OneClickError) {
          return manual(options, error.message, error.blockedHost);
        }
        throw error;
      }
      await decide(db, address, 'unsubscribed', now(), { method: 'one-click' });
      return {
        status: 'unsubscribed' as const,
        method: 'one-click',
        archived: await archiveSenderMail(address),
      };
    },
  );

  app.post<{ Body: { address: string; method: 'link' | 'mailto' } }>(
    '/api/unsubscribe/done',
    {
      schema: {
        body: {
          ...addressBody,
          required: ['address', 'method'],
          properties: {
            ...addressBody.properties,
            method: { type: 'string', enum: ['link', 'mailto'] },
          },
        },
      },
    },
    async (request) => {
      const address = request.body.address.trim().toLowerCase();
      await statsFor(address);
      await decide(db, address, 'unsubscribed', now(), { method: request.body.method });
      return {
        status: 'unsubscribed' as const,
        method: request.body.method,
        archived: await archiveSenderMail(address),
      };
    },
  );

  app.post<{ Body: { address: string } }>(
    '/api/unsubscribe/keep',
    { schema: { body: addressBody } },
    async (request) => {
      await decide(db, request.body.address.trim(), 'kept', now());
      return { status: 'kept' };
    },
  );

  app.post<{ Body: { address: string } }>(
    '/api/unsubscribe/snooze',
    { schema: { body: addressBody } },
    async (request) => {
      const snoozedUntil = new Date(now().getTime() + SNOOZE_DAYS * DAY);
      await decide(db, request.body.address.trim(), 'snoozed', now(), { snoozedUntil });
      return { status: 'snoozed', snoozedUntil };
    },
  );

  /** Puts a sender back in the queue. A one-click request already sent can't be taken back. */
  // Clears a sender's mail from the inbox without unsubscribing or deciding anything.
  app.post<{ Body: { address: string } }>(
    '/api/unsubscribe/archive',
    { schema: { body: addressBody } },
    async (request) => {
      const address = request.body.address.trim().toLowerCase();
      await statsFor(address);
      return { archived: await archiveSenderMail(address) };
    },
  );

  app.post<{ Body: { address: string } }>(
    '/api/unsubscribe/undo',
    { schema: { body: addressBody } },
    async (request) => {
      await db
        .delete(unsubscribeSenders)
        .where(eq(unsubscribeSenders.address, request.body.address.trim().toLowerCase()));
      return { status: 'waiting' };
    },
  );
}
