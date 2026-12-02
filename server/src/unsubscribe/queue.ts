import { and, eq, gte, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages, unsubscribeSenders, vipSenders } from '../db/schema.js';
import { senderMatches } from '../rules/rules.js';
import { parseUnsubscribe } from './header.js';

/*
 * The unsubscribe queue, built only from mail the app already stores: everything that has been in
 * the inbox since the first sync, including mail archived since. Nothing looks at All Mail.
 */

export const WINDOW_DAYS = 90;
export const MIN_EMAILS = 2;
export const SNOOZE_DAYS = 30;
/** How long after unsubscribing a sender may keep sending before it counts as ignoring it. */
export const FOLLOW_UP_DAYS = 10;

const DAY = 24 * 60 * 60 * 1000;

export type SenderStatus = 'unsubscribed' | 'kept' | 'snoozed' | 'ignoring';

export interface SenderStats {
  address: string;
  name: string;
  total: number;
  unread: number;
  inInbox: number;
  newestAt: Date;
  newestSubject: string;
  /** The newest email with an unsubscribe header, whose headers are used. */
  newestId: string;
  listUnsubscribe: string | null;
  listUnsubscribePost: string | null;
}

/** What the queue shows about a sender. The links themselves stay on the server until needed. */
export interface QueueSender {
  address: string;
  name: string;
  total: number;
  unread: number;
  /** Their emails still in the inbox, which Archive would clear. */
  inInbox: number;
  newestAt: Date;
  newestSubject: string;
  offers: { oneClick: boolean; link: boolean; mailto: boolean };
}

export interface DecidedSender extends QueueSender {
  status: SenderStatus;
  method: string | null;
  decidedAt: Date;
  snoozedUntil: Date | null;
}

/**
 * Per-sender counts for the last 90 days of stored mail that offers an unsubscribe. A sender with
 * any mail sorted as spam is left out: unsubscribing from real spam confirms the address is live.
 */
export async function senderStats(db: Db, now: Date, address?: string): Promise<SenderStats[]> {
  const address_ = sql<string>`lower(${messages.fromAddress})`;
  const newest = <T>(column: unknown) =>
    sql<T>`(array_agg(${column} order by ${messages.receivedAt} desc))[1]`;
  const rows = await db
    .select({
      address: address_,
      name: newest<string>(messages.fromName),
      total: sql<number>`count(*)::int`,
      unread: sql<number>`(count(*) filter (where ${messages.unread}))::int`,
      inInbox: sql<number>`(count(*) filter (where ${messages.inInbox}))::int`,
      newestAt: sql<Date>`max(${messages.receivedAt})`.mapWith(messages.receivedAt),
      newestSubject: newest<string>(messages.subject),
      newestId: newest<string>(messages.id),
      listUnsubscribe: newest<string | null>(messages.listUnsubscribe),
      listUnsubscribePost: newest<string | null>(messages.listUnsubscribePost),
    })
    .from(messages)
    .where(
      and(
        gte(messages.receivedAt, new Date(now.getTime() - WINDOW_DAYS * DAY)),
        isNotNull(messages.listUnsubscribe),
        address === undefined ? undefined : eq(address_, address.toLowerCase()),
      ),
    )
    .groupBy(address_)
    .having(
      sql`count(*) filter (where ${messages.category} = 'spam' or 'SPAM' = any(${messages.labelIds})) = 0`,
    );
  return rows;
}

const offersOf = (stats: SenderStats) => {
  const options = parseUnsubscribe(stats.listUnsubscribe, stats.listUnsubscribePost);
  return {
    oneClick: options.oneClick,
    link: options.link !== null,
    mailto: options.mailto !== null,
  };
};

const toQueueSender = (stats: SenderStats): QueueSender => ({
  address: stats.address,
  name: stats.name,
  total: stats.total,
  unread: stats.unread,
  inInbox: stats.inInbox,
  newestAt: stats.newestAt,
  newestSubject: stats.newestSubject,
  offers: offersOf(stats),
});

/** The queue, the senders still sending after unsubscribing, and every other decision. */
export async function buildQueue(db: Db, now: Date) {
  const [stats, decisions, vips] = await Promise.all([
    senderStats(db, now),
    db.select().from(unsubscribeSenders),
    db.select().from(vipSenders),
  ]);
  const decided = new Map(decisions.map((row) => [row.address, row]));
  const isVip = (address: string) => vips.some((vip) => senderMatches(address, vip.match));
  const byAddress = new Map(stats.map((row) => [row.address, row]));

  const queue = stats
    .filter((row) => {
      if (row.total < MIN_EMAILS || isVip(row.address)) return false;
      const decision = decided.get(row.address);
      if (!decision) return true;
      // A snooze that has ended puts the sender back in the queue.
      return decision.status === 'snoozed' && (decision.snoozedUntil ?? now) <= now;
    })
    .map(toQueueSender)
    .filter((sender) => sender.offers.link || sender.offers.mailto)
    .sort(
      (a, b) =>
        b.unread - a.unread || b.total - a.total || b.newestAt.getTime() - a.newestAt.getTime(),
    );

  const describe = (row: (typeof decisions)[number]): DecidedSender => {
    const known = byAddress.get(row.address);
    return {
      ...(known
        ? toQueueSender(known)
        : {
            address: row.address,
            name: '',
            total: 0,
            unread: 0,
            inInbox: 0,
            newestAt: row.decidedAt,
            newestSubject: '',
            offers: { oneClick: false, link: false, mailto: false },
          }),
      status: row.status as SenderStatus,
      method: row.method,
      decidedAt: row.decidedAt,
      snoozedUntil: row.snoozedUntil,
    };
  };
  const newestDecision = (a: DecidedSender, b: DecidedSender) =>
    b.decidedAt.getTime() - a.decidedAt.getTime();

  return {
    queue,
    stillSending: decisions
      .filter((row) => row.status === 'ignoring')
      .map(describe)
      .sort(newestDecision),
    decided: decisions
      .filter(
        (row) =>
          row.status === 'unsubscribed' ||
          row.status === 'kept' ||
          (row.status === 'snoozed' && (row.snoozedUntil ?? now) > now),
      )
      .map(describe)
      .sort(newestDecision),
  };
}

export type UnsubscribeQueue = Awaited<ReturnType<typeof buildQueue>>;

/** Records a decision about a sender, replacing any earlier one. */
export async function decide(
  db: Db,
  address: string,
  status: SenderStatus,
  now: Date,
  extra: { method?: string; snoozedUntil?: Date } = {},
) {
  const values = {
    status,
    method: extra.method ?? null,
    decidedAt: now,
    snoozedUntil: extra.snoozedUntil ?? null,
  };
  await db
    .insert(unsubscribeSenders)
    .values({ address: address.toLowerCase(), ...values })
    .onConflictDoUpdate({ target: unsubscribeSenders.address, set: values });
}
