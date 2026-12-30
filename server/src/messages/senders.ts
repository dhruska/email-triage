import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';

/** Addresses are compared without regard to case. */
export const senderAddress = sql<string>`lower(${messages.fromAddress})`;

export interface InboxFilter {
  /** A category, or 'unsorted'. */
  category?: string;
  /** Only mail you kept. */
  kept?: boolean;
}

/** The inbox, or the part of it a filter covers. */
export function inboxWhere({ category, kept }: InboxFilter) {
  return and(
    eq(messages.inInbox, true),
    category === undefined
      ? undefined
      : category === 'unsorted'
        ? isNull(messages.category)
        : eq(messages.category, category),
    kept ? isNotNull(messages.keptAt) : undefined,
  );
}

/**
 * The whole inbox by sender, most emails first. Each sender comes with the IDs of its emails, so
 * the app archives exactly what it showed: mail that arrives after the page loaded isn't archived
 * unseen. Emails you kept are listed apart, since archiving a sender leaves them out.
 */
export async function inboxSenders(db: Db, filter: InboxFilter) {
  const newest = sql`order by ${messages.receivedAt} desc, ${messages.id}`;
  const ids = (kept: boolean) =>
    sql<
      string[]
    >`coalesce(array_agg(${messages.id} ${newest}) filter (where ${messages.keptAt} is ${
      kept ? sql`not null` : sql`null`
    }), '{}')`;
  return db
    .select({
      address: senderAddress,
      name: sql<string>`(array_agg(${messages.fromName} ${newest}))[1]`,
      unread: sql<number>`(count(*) filter (where ${messages.unread}))::int`,
      newestAt: sql<Date>`max(${messages.receivedAt})`.mapWith(messages.receivedAt),
      newestSubject: sql<string>`(array_agg(${messages.subject} ${newest}))[1]`,
      ids: ids(false),
      keptIds: ids(true),
    })
    .from(messages)
    .where(inboxWhere(filter))
    .groupBy(senderAddress)
    .orderBy(desc(sql`count(*)`), desc(sql`max(${messages.receivedAt})`));
}
