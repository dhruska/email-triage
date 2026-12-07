import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Category } from '../categories.js';
import type { Db } from '../db/client.js';
import { messages, unsubscribeSenders, vipSenders } from '../db/schema.js';
import { summaryColumns, toSummary } from '../messages/summary.js';
import { criteriaFrom } from '../recruiters/criteria.js';
import { conversationDetails } from '../recruiters/log.js';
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
      .select({ ...summaryColumns, alertDismissedAt: messages.alertDismissedAt })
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

  /*
   * A recruiter match is judged on the whole conversation, as the recruiter log shows it: pay can
   * be in the first email and "remote" only in a follow-up. Only the newest Recruiter email in
   * the inbox carries the alert, so a conversation alerts once.
   */
  const recruiterThreads = [
    ...new Set(rows.filter((row) => row.category === 'recruiter').map((row) => row.threadId)),
  ];
  const recruiterEmails =
    recruiterThreads.length === 0
      ? []
      : await db
          .select({
            threadId: messages.threadId,
            extracted: messages.extracted,
            recruiterEdited: messages.recruiterEdited,
          })
          .from(messages)
          .where(
            and(eq(messages.category, 'recruiter'), inArray(messages.threadId, recruiterThreads)),
          )
          .orderBy(desc(messages.receivedAt));
  const byThread = new Map<string, typeof recruiterEmails>();
  for (const email of recruiterEmails) {
    byThread.set(email.threadId, [...(byThread.get(email.threadId) ?? []), email]);
  }
  const alerted = new Set<string>();
  const recruiterFor = (row: { category: string | null; threadId: string }) => {
    if (row.category !== 'recruiter' || alerted.has(row.threadId)) return null;
    alerted.add(row.threadId);
    return conversationDetails(byThread.get(row.threadId) ?? []);
  };

  // Rows are newest first, so the first Recruiter email of each conversation is its newest.
  const inbox = rows.map(({ alertDismissedAt, ...row }) => {
    const recruiter = recruiterFor(row);
    return {
      ...toSummary(row),
      // A cleared alert stays cleared; the email stays in the inbox.
      reasons: alertDismissedAt
        ? []
        : alertsFor({ ...row, recruiter }, alertSettings, today, lastDueDay),
    };
  });

  /** Each conversation's emails in the inbox, which archiving its alert clears together. */
  const inThread = new Map<string, string[]>();
  for (const message of inbox) {
    inThread.set(message.threadId, [...(inThread.get(message.threadId) ?? []), message.id]);
  }

  /** Emails whose alert you cleared: you've said they aren't urgent. */
  const cleared = new Set(rows.filter((row) => row.alertDismissedAt).map((row) => row.id));

  /**
   * Mail that still matters: mail you kept, an alert, the model's priority flag unless you cleared
   * its alert, or a deadline that hasn't passed.
   */
  const stillMatters = (message: (typeof inbox)[number]) =>
    message.kept ||
    message.reasons.length > 0 ||
    (message.priority && !cleared.has(message.id)) ||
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
    /** Needs you conversations in the inbox, as the Inbox's filter counts them; Today links there. */
    needsYou: new Set(
      inbox.filter((message) => message.category === 'needs_you').map((m) => m.threadId),
    ).size,
    suggested,
    spam: inbox.filter((message) => message.category === 'spam').length,
  };
}

export type Today = Awaited<ReturnType<typeof buildToday>>;
export type { AlertReason };
