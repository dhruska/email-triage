import { and, eq, isNotNull, lt, ne, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages } from '../db/schema.js';
import { getAppSettings } from '../settings.js';

/*
 * Clears the email text the app keeps, the model's summary and Gmail's snippet, from mail that
 * left the inbox longer ago than the retention setting. Headers, categories, flags and extracted
 * details stay, for sender counts and the recruiter and receipt logs.
 */

/** The moment `months` before `now`. */
export function monthsBefore(now: Date, months: number): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}

/** Clears old summaries and snippets; returns how many emails were cleared. */
export async function clearOldText(db: Db, now: Date): Promise<number> {
  const { retentionMonths } = await getAppSettings(db);
  const cleared = await db
    .update(messages)
    .set({ summary: null, snippet: '' })
    .where(
      and(
        eq(messages.inInbox, false),
        lt(messages.leftInboxAt, monthsBefore(now, retentionMonths)),
        // Only rows with something left to clear, so the count means something.
        or(isNotNull(messages.summary), ne(messages.snippet, '')),
      ),
    )
    .returning({ id: messages.id });
  return cleared.length;
}
