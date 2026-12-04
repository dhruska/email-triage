import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';
import type { RecruiterDetails } from '../model/classification.js';
import {
  hasCriteria,
  matchCriteria,
  recruiterDetailsOf,
  type CriteriaResult,
  type RecruiterCriteria,
} from './criteria.js';

/*
 * The recruiter log: every email sorted as Recruiter, in the inbox or archived, of any age, one
 * row per Gmail conversation. Only mail that reached the inbox is stored, so nothing here comes
 * from All Mail. Retention never removes these details.
 */

export interface LogFilters {
  /** Words to find in the company, role, subject or sender. */
  q?: string;
  match?: boolean;
  remote?: boolean;
  pay?: boolean;
  inbox?: boolean;
}

export interface LogRow {
  threadId: string;
  /** The newest email, which the row links to and which corrections are saved on. */
  messageId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: Date;
  emails: number;
  inInbox: boolean;
  details: RecruiterDetails;
  /** The details were corrected by hand. */
  edited: boolean;
  /** The local model is still reading the details. */
  reading: boolean;
  match: CriteriaResult;
}

const EMPTY: RecruiterDetails = {
  company: null,
  role: null,
  level: null,
  pay: null,
  location: null,
  remote: null,
};

/** Each field from the newest email that has it. */
function merge(all: Array<RecruiterDetails | null>): RecruiterDetails {
  const merged = { ...EMPTY };
  for (const details of [...all].reverse()) {
    if (!details) continue;
    for (const key of Object.keys(EMPTY) as Array<keyof RecruiterDetails>) {
      if (details[key] !== null) (merged as Record<string, unknown>)[key] = details[key];
    }
  }
  return merged;
}

/**
 * A conversation's recruiter details, from its emails newest first: each field from the newest
 * email that has it. Details corrected by hand on the newest email are used as they are, gaps
 * and all. The log and recruiter-match alerts both use this, so they always agree.
 */
export function conversationDetails(
  emails: Array<{ extracted: unknown; recruiterEdited: boolean }>,
): RecruiterDetails {
  const newest = emails[0];
  if (!newest) return { ...EMPTY };
  return newest.recruiterEdited
    ? (recruiterDetailsOf(newest.extracted) ?? { ...EMPTY })
    : merge(emails.map((email) => recruiterDetailsOf(email.extracted)));
}

export async function recruiterLog(db: Db, criteria: RecruiterCriteria, filters: LogFilters = {}) {
  const rows = await db
    .select({
      id: messages.id,
      threadId: messages.threadId,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      subject: messages.subject,
      receivedAt: messages.receivedAt,
      inInbox: messages.inInbox,
      extracted: messages.extracted,
      recruiterEdited: messages.recruiterEdited,
      recruiterStatus: messages.recruiterStatus,
    })
    .from(messages)
    .where(eq(messages.category, 'recruiter'))
    .orderBy(desc(messages.receivedAt));

  const threads = new Map<string, typeof rows>();
  for (const row of rows) threads.set(row.threadId, [...(threads.get(row.threadId) ?? []), row]);

  const log: LogRow[] = [...threads.values()].map((emails) => {
    const newest = emails[0]!;
    const details = conversationDetails(emails);
    return {
      threadId: newest.threadId,
      messageId: newest.id,
      fromName: newest.fromName,
      fromAddress: newest.fromAddress,
      subject: newest.subject,
      receivedAt: newest.receivedAt,
      emails: emails.length,
      inInbox: emails.some((email) => email.inInbox),
      details,
      edited: emails.some((email) => email.recruiterEdited),
      reading: emails.some((email) => email.recruiterStatus === 'pending'),
      match: matchCriteria(details, criteria),
    };
  });

  const words = (filters.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const shown = log.filter((row) => {
    if (filters.match && !row.match.matches) return false;
    if (filters.remote && row.details.remote !== true) return false;
    if (filters.pay && row.details.pay === null) return false;
    if (filters.inbox && !row.inInbox) return false;
    const haystack = [row.details.company, row.details.role, row.subject, row.fromName]
      .join(' ')
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  return { rows: shown, total: log.length, criteriaSet: hasCriteria(criteria) };
}
