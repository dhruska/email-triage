import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { isCategory } from '../categories.js';
import { messages, senderRules, syncState, vipSenders } from '../db/schema.js';
import type { MessageHeaders } from '../gmail/api.js';
import { applyRules, type RuleSettings } from '../rules/rules.js';

export type SyncState = typeof syncState.$inferSelect;

/** Where sync is up to; the row is created the first time it's asked for. */
export async function getSyncState(db: Db): Promise<SyncState> {
  await db.insert(syncState).values({ id: 1 }).onConflictDoNothing();
  const [state] = await db.select().from(syncState).where(eq(syncState.id, 1));
  return state!;
}

export async function updateSyncState(db: Db, values: Partial<Omit<SyncState, 'id'>>) {
  await getSyncState(db);
  await db.update(syncState).set(values).where(eq(syncState.id, 1));
}

/** The user's VIP senders and sender rules, from the database. */
export async function loadRuleSettings(db: Db): Promise<RuleSettings> {
  const [vips, rules] = await Promise.all([
    db.select().from(vipSenders),
    db.select().from(senderRules),
  ]);
  return {
    vipSenders: vips.map((vip) => vip.match),
    senderRules: rules.flatMap((rule) =>
      isCategory(rule.category) ? [{ match: rule.match, category: rule.category }] : [],
    ),
  };
}

/**
 * Saves a message's headers, labels and snippet, sorted by the rules. Bodies are never stored.
 * A category chosen by hand is kept.
 */
export async function saveMessage(
  db: Db,
  headers: MessageHeaders,
  now: Date,
  rules: RuleSettings = { vipSenders: [], senderRules: [] },
) {
  const match = applyRules(headers, rules);
  const sorted = {
    category: match?.category ?? null,
    categoryRule: match?.rule ?? null,
    categorySetBy: match ? 'rule' : null,
  };
  const keepIfByHand = (column: keyof typeof sorted) =>
    sql`case when ${messages.categorySetBy} = 'user' then ${messages[column]} else excluded.${sql.identifier(
      { category: 'category', categoryRule: 'category_rule', categorySetBy: 'category_set_by' }[
        column
      ],
    )} end`;
  const values = {
    threadId: headers.threadId,
    fromName: headers.fromName,
    fromAddress: headers.fromAddress,
    toHeader: headers.toHeader,
    subject: headers.subject,
    snippet: headers.snippet,
    receivedAt: headers.receivedAt,
    labelIds: headers.labelIds,
    inInbox: headers.labelIds.includes('INBOX'),
    unread: headers.labelIds.includes('UNREAD'),
    listUnsubscribe: headers.listUnsubscribe,
    listUnsubscribePost: headers.listUnsubscribePost,
    listId: headers.listId,
    precedence: headers.precedence,
    autoSubmitted: headers.autoSubmitted,
    syncedAt: now,
  };
  await db
    .insert(messages)
    .values({ id: headers.id, ...values, ...sorted })
    .onConflictDoUpdate({
      target: messages.id,
      set: {
        ...values,
        category: keepIfByHand('category'),
        categoryRule: keepIfByHand('categoryRule'),
        categorySetBy: keepIfByHand('categorySetBy'),
      },
    });
}

/** Sorts stored mail again, after the rules or the user's settings change. Keeps hand choices. */
export async function resortStoredMessages(db: Db) {
  const rules = await loadRuleSettings(db);
  const rows = await db
    .select()
    .from(messages)
    .where(or(isNull(messages.categorySetBy), ne(messages.categorySetBy, 'user')));
  let changed = 0;
  for (const row of rows) {
    const match = applyRules(row, rules);
    const category = match?.category ?? null;
    const rule = match?.rule ?? null;
    if (category === row.category && rule === row.categoryRule) continue;
    await db
      .update(messages)
      .set({ category, categoryRule: rule, categorySetBy: match ? 'rule' : null })
      .where(eq(messages.id, row.id));
    changed += 1;
  }
  return changed;
}

/** Puts a message in a category by hand (null for Unsorted). Rules won't change it after this. */
export async function setCategoryByHand(db: Db, ids: string[], category: string | null) {
  if (ids.length === 0) return;
  await db
    .update(messages)
    .set({ category, categoryRule: null, categorySetBy: 'user' })
    .where(inArray(messages.id, ids));
}

/** The IDs of messages currently stored as in the inbox. */
export async function storedInboxIds(db: Db): Promise<Set<string>> {
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.inInbox, true));
  return new Set(rows.map((row) => row.id));
}

/** Which of these IDs are stored at all, in the inbox or not. */
export async function storedIds(db: Db, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: messages.id }).from(messages).where(inArray(messages.id, ids));
  return new Set(rows.map((row) => row.id));
}

/** Marks messages as no longer in the inbox, such as mail archived in the Gmail app. */
export async function markOutOfInbox(db: Db, ids: string[], now: Date) {
  if (ids.length === 0) return;
  await db
    .update(messages)
    .set({ inInbox: false, syncedAt: now })
    .where(and(inArray(messages.id, ids), eq(messages.inInbox, true)));
}

/** Forgets messages that were permanently deleted in Gmail. */
export async function forgetMessages(db: Db, ids: string[]) {
  if (ids.length === 0) return;
  await db.delete(messages).where(inArray(messages.id, ids));
}
