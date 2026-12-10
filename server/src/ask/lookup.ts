import { and, desc, eq, gte, ilike, isNotNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { CATEGORIES, isCategory, type Category } from '../categories.js';
import type { Executor } from '../db/client.js';
import { messages } from '../db/schema.js';
import type { RecruiterDetails } from '../model/classification.js';
import { recruiterDetailsOf } from '../recruiters/criteria.js';

/*
 * Ask's lookup of the app's own data: mail it has stored, which is everything that reached the
 * inbox since it was set up, with the category, summary, flags and job details the model added.
 * Answers questions such as "How many recruiters wrote this month?" with no Gmail searches.
 */

export const LOOKUP_ROWS = 20;

export interface LookupFilters {
  category?: Category;
  /** Part of a sender's name or address. */
  from?: string;
  /** YYYY-MM-DD, inclusive. */
  after?: string;
  /** YYYY-MM-DD, exclusive. */
  before?: string;
  inInbox?: boolean;
  hasDeadline?: boolean;
}

export interface StoredMail {
  id: string;
  threadId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: Date;
  category: string | null;
  inInbox: boolean;
  summary: string | null;
  deadline: string | null;
  amountValue: string | null;
  amountCurrency: string | null;
  recruiter: RecruiterDetails | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Reads the model's arguments into filters, or says what's wrong with them. */
export function parseFilters(args: Record<string, unknown>): LookupFilters | string {
  const filters: LookupFilters = {};
  if (args.category !== undefined && args.category !== null && args.category !== '') {
    if (!isCategory(args.category)) return `category must be one of ${CATEGORIES.join(', ')}.`;
    filters.category = args.category;
  }
  if (typeof args.from === 'string' && args.from.trim()) filters.from = args.from.trim();
  for (const key of ['after', 'before'] as const) {
    const value = args[key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || !DATE.test(value))
      return `${key} must be a date as YYYY-MM-DD.`;
    filters[key] = value;
  }
  if (typeof args.in_inbox === 'boolean') filters.inInbox = args.in_inbox;
  if (typeof args.has_deadline === 'boolean') filters.hasDeadline = args.has_deadline;
  return filters;
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Stored mail matching the filters, newest first: the total, and up to 20 rows. */
export async function lookupStoredMail(
  db: Executor,
  filters: LookupFilters,
  timeZone: string,
): Promise<{ total: number; rows: StoredMail[] }> {
  const where: SQL[] = [];
  if (filters.category) where.push(eq(messages.category, filters.category));
  if (filters.from) {
    const like = `%${escapeLike(filters.from)}%`;
    where.push(or(ilike(messages.fromAddress, like), ilike(messages.fromName, like))!);
  }
  // Dates are days in the Mac's time zone, as the reader means them.
  const dayStart = (day: string) => sql`(${day}::date)::timestamp at time zone ${timeZone}`;
  if (filters.after) where.push(gte(messages.receivedAt, dayStart(filters.after)));
  if (filters.before) where.push(lt(messages.receivedAt, dayStart(filters.before)));
  if (filters.inInbox !== undefined) where.push(eq(messages.inInbox, filters.inInbox));
  if (filters.hasDeadline) where.push(isNotNull(messages.deadline));
  const condition = where.length > 0 ? and(...where) : undefined;

  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(condition);
  const rows = await db
    .select({
      id: messages.id,
      threadId: messages.threadId,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      subject: messages.subject,
      receivedAt: messages.receivedAt,
      category: messages.category,
      inInbox: messages.inInbox,
      summary: messages.summary,
      deadline: messages.deadline,
      amountValue: messages.amountValue,
      amountCurrency: messages.amountCurrency,
      extracted: messages.extracted,
    })
    .from(messages)
    .where(condition)
    .orderBy(desc(messages.receivedAt))
    .limit(LOOKUP_ROWS);
  return {
    total: count?.n ?? 0,
    rows: rows.map(({ extracted, ...row }) => ({
      ...row,
      recruiter: row.category === 'recruiter' ? recruiterDetailsOf(extracted) : null,
    })),
  };
}
