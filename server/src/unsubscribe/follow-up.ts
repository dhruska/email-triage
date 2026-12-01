import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages, unsubscribeSenders } from '../db/schema.js';
import { FOLLOW_UP_DAYS } from './queue.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Marks senders still sending more than 10 days after you unsubscribed as ignoring it. Run daily
 * by the worker. Returns the addresses newly marked.
 */
export async function checkFollowUps(db: Db, now: Date): Promise<string[]> {
  const unsubscribed = await db
    .select()
    .from(unsubscribeSenders)
    .where(eq(unsubscribeSenders.status, 'unsubscribed'));
  const ignoring: string[] = [];
  for (const sender of unsubscribed) {
    const graceEnds = new Date(sender.decidedAt.getTime() + FOLLOW_UP_DAYS * DAY);
    if (graceEnds > now) continue;
    const [late] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          sql`lower(${messages.fromAddress}) = ${sender.address}`,
          gt(messages.receivedAt, graceEnds),
        ),
      )
      .limit(1);
    if (late) ignoring.push(sender.address);
  }
  if (ignoring.length > 0) {
    await db
      .update(unsubscribeSenders)
      .set({ status: 'ignoring' })
      .where(inArray(unsubscribeSenders.address, ignoring));
  }
  return ignoring;
}
