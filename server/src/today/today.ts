import { desc, eq, inArray } from 'drizzle-orm';
import type { Category } from '../categories.js';
import type { Db } from '../db/client.js';
import { messages, unsubscribeSenders, vipSenders } from '../db/schema.js';
import { summaryColumns, toSummary } from '../messages/summary.js';
import { criteriaFrom, recruiterDetailsOf } from '../recruiters/criteria.js';
import { getAppSettings } from '../settings.js';
import { alertsFor, type AlertReason } from './alerts.js';
import { localDate, localTimeZone } from '../dates.js';

/*
 * The Today page, worked out from the inbox as it is right now. Only inbox mail counts: nothing
 * here looks at All Mail, and nothing is stored.
 */

/** Categories the spec marks "suggested for archive", in the order Today shows them. */
export const SUGGESTED_CATEGORIES = [
  'newsletters',
  'orders',
  'receipts',
  'fyi',
  'recruiter',
] as const satisfies readonly Category[];

/** The suggested group for mail from senders you've unsubscribed from, shown first. */
export const UNSUBSCRIBED_GROUP = 'unsubscribed';

/** Alert reasons belong only to the Priority strip. */
function withoutReasons<T extends { reasons: unknown }>(message: T): Omit<T, 'reasons'> {
  const { reasons, ...rest } = message;
  void reasons;
  return rest;
}

export async function buildToday(db: Db, now: Date, timeZone = localTimeZone()) {
  const [settings, vips, unsubscribed, rows] = await Promise.all([
    getAppSettings(db),
    db.select().from(vipSenders),
    db
      .select({ address: unsubscribeSenders.address })
      .from(unsubscribeSenders)
      .where(inArray(unsubscribeSenders.status, ['unsubscribed', 'ignoring'])),
    db
      .select({
        ...summaryColumns,
        extracted: messages.extracted,
      })
      .from(messages)
      .where(eq(messages.inInbox, true))
      .orderBy(desc(messages.receivedAt)),
  ]);

  const today = localDate(now, timeZone);
  const lastDueDay = localDate(now, timeZone, settings.billDueDays);
  const alertSettings = {
    ...settings,
    vipSenders: vips.map((vip) => vip.match),
    recruiterCriteria: criteriaFrom(settings),
  };

  const inbox = rows.map(({ extracted, ...row }) => ({
    ...toSummary(row),
    reasons: alertsFor(
      { ...row, recruiter: recruiterDetailsOf(extracted) },
      alertSettings,
      today,
      lastDueDay,
    ),
  }));

  /** Each conversation's emails in the inbox, which archiving its alert clears together. */
  const inThread = new Map<string, string[]>();
  for (const message of inbox) {
    inThread.set(message.threadId, [...(inThread.get(message.threadId) ?? []), message.id]);
  }

  /** Mail that still matters: an alert, the priority flag, or a deadline that hasn't passed. */
  const stillMatters = (message: (typeof inbox)[number]) =>
    message.reasons.length > 0 ||
    message.priority ||
    (message.deadline !== null && message.deadline >= today);

  const gone = new Set(unsubscribed.map((sender) => sender.address));
  const fromGone = (message: (typeof inbox)[number]) => gone.has(message.fromAddress.toLowerCase());
  const suggested = [
    {
      category: UNSUBSCRIBED_GROUP,
      messages: inbox.filter((m) => fromGone(m) && !stillMatters(m)).map(withoutReasons),
    },
    ...SUGGESTED_CATEGORIES.map((category) => ({
      category,
      messages: inbox
        .filter((m) => m.category === category && !fromGone(m) && !stillMatters(m))
        .map(withoutReasons),
    })),
  ].filter((group) => group.messages.length > 0);

  return {
    alerts: inbox
      .filter((message) => message.reasons.length > 0)
      .map((message) => ({ ...message, conversationIds: inThread.get(message.threadId)! })),
    needsYou: inbox
      .filter((message) => message.category === 'needs_you' && message.reasons.length === 0)
      .map(withoutReasons),
    suggested,
    spam: inbox.filter((message) => message.category === 'spam').length,
  };
}

export type Today = Awaited<ReturnType<typeof buildToday>>;
export type { AlertReason };
