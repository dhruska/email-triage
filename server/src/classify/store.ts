import { and, count, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { learnedExamples, messages } from '../db/schema.js';
import { isCategory } from '../categories.js';
import type { Classification } from '../model/classification.js';
import type { LearnedExample } from '../model/prompt.js';
import { decideCategory } from '../rules/decide.js';
import { applyRules } from '../rules/rules.js';
import type { SortSettings } from '../sync/store.js';

/** Inbox mail waiting for the model, newest first, so new mail goes ahead of the first-run backlog. */
export async function nextToClassify(db: Db): Promise<string | null> {
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.classifyStatus, 'pending'), eq(messages.inInbox, true)))
    .orderBy(desc(messages.receivedAt))
    .limit(1);
  return row?.id ?? null;
}

/** How much inbox mail is waiting for the model. */
export async function countWaiting(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(messages)
    .where(and(eq(messages.classifyStatus, 'pending'), eq(messages.inInbox, true)));
  return row?.n ?? 0;
}

/** Takes a message off the queue without reading it, such as one deleted in Gmail meanwhile. */
export async function skipClassifying(db: Db, id: string) {
  await db.update(messages).set({ classifyStatus: 'skipped' }).where(eq(messages.id, id));
}

/** Counts a failed attempt; after `maxAttempts` the message stays as it is, unread by the model. */
export async function recordClassifyFailure(db: Db, id: string, maxAttempts: number) {
  await db
    .update(messages)
    .set({
      classifyAttempts: sql`${messages.classifyAttempts} + 1`,
      classifyStatus: sql`case when ${messages.classifyAttempts} + 1 >= ${maxAttempts} then 'failed' else 'pending' end`,
    })
    .where(eq(messages.id, id));
}

/**
 * Saves what the model said about a message, then sorts it: the user's own rules still win, the
 * model wins when it's sure enough, and a category chosen by hand is never changed.
 */
export async function saveClassification(
  db: Db,
  id: string,
  result: Classification,
  model: string,
  sort: SortSettings,
  now: Date,
) {
  const [row] = await db.select().from(messages).where(eq(messages.id, id));
  if (!row) return;
  await db
    .update(messages)
    .set({
      classifyStatus: 'done',
      classifiedAt: now,
      classifiedWith: model,
      modelCategory: result.category,
      confidence: result.confidence,
      summary: result.summary || null,
      priority: result.flags.priority,
      deadline: result.flags.deadline,
      amountValue: result.flags.amount ? result.flags.amount.value.toFixed(2) : null,
      amountCurrency: result.flags.amount?.currency ?? null,
      extracted: result.recruiter ? { recruiter: result.recruiter } : null,
    })
    .where(eq(messages.id, id));

  const decision = decideCategory(
    applyRules(row, sort),
    { category: result.category, confidence: result.confidence },
    sort.confidenceThreshold,
  );
  await db
    .update(messages)
    .set({
      category: decision.category,
      categoryRule: decision.rule,
      categorySetBy: decision.setBy,
    })
    .where(
      and(
        eq(messages.id, id),
        // Checked here rather than from `row`, in case it was moved by hand just now.
        or(isNull(messages.categorySetBy), ne(messages.categorySetBy, 'user')),
      ),
    );
}

/** Learned examples, newest first, for the prompt. */
export async function loadExamples(db: Db, limit = 200): Promise<LearnedExample[]> {
  const rows = await db
    .select()
    .from(learnedExamples)
    .orderBy(desc(learnedExamples.createdAt), desc(learnedExamples.id))
    .limit(limit);
  return rows.flatMap((row) =>
    isCategory(row.category)
      ? [
          {
            messageId: row.messageId,
            fromAddress: row.fromAddress,
            fromName: row.fromName,
            subject: row.subject,
            snippet: row.snippet,
            category: row.category,
          },
        ]
      : [],
  );
}
