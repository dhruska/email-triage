import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { isCategory } from '../categories.js';
import { messages, senderRules, syncState, vipSenders } from '../db/schema.js';
import type { MessageHeaders } from '../gmail/api.js';
import {
  decideCategory,
  initialClassifyStatus,
  OWN_RULES,
  type ModelOpinion,
} from '../rules/decide.js';
import { applyRules, type RuleSettings } from '../rules/rules.js';
import { DEFAULT_SETTINGS, getAppSettings } from '../settings.js';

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

/** What sorting needs from the database: the user's rules and the model's confidence threshold. */
export interface SortSettings extends RuleSettings {
  confidenceThreshold: number;
}

export const NO_SORT_SETTINGS: SortSettings = {
  vipSenders: [],
  senderRules: [],
  confidenceThreshold: DEFAULT_SETTINGS.confidenceThreshold,
};

/** The user's VIP senders, sender rules and confidence threshold, from the database. */
export async function loadSortSettings(db: Db): Promise<SortSettings> {
  const [vips, rules, app] = await Promise.all([
    db.select().from(vipSenders),
    db.select().from(senderRules),
    getAppSettings(db),
  ]);
  return {
    vipSenders: vips.map((vip) => vip.match),
    senderRules: rules.flatMap((rule) =>
      isCategory(rule.category) ? [{ match: rule.match, category: rule.category }] : [],
    ),
    confidenceThreshold: app.confidenceThreshold,
  };
}

/** The model's stored opinion of a message, if it has read it. */
function storedOpinion(row: {
  modelCategory: string | null;
  confidence: number | null;
}): ModelOpinion | null {
  return isCategory(row.modelCategory) && row.confidence !== null
    ? { category: row.modelCategory, confidence: row.confidence }
    : null;
}

export interface SaveOptions {
  /** True while the first full sync of the inbox is running; see initialClassifyStatus. */
  firstRun?: boolean;
}

/**
 * Saves a message's headers, labels and snippet, sorted by the rules and anything the model
 * already said about it. Bodies are never stored. A category chosen by hand is kept, and so is the
 * model's choice unless one of the user's own rules now applies.
 */
export async function saveMessage(
  db: Db,
  headers: MessageHeaders,
  now: Date,
  sort: SortSettings = NO_SORT_SETTINGS,
  options: SaveOptions = {},
) {
  const [existing] = await db
    .select({ modelCategory: messages.modelCategory, confidence: messages.confidence })
    .from(messages)
    .where(eq(messages.id, headers.id));
  const match = applyRules(headers, sort);
  const decision = decideCategory(
    match,
    existing ? storedOpinion(existing) : null,
    sort.confidenceThreshold,
  );
  const sorted = {
    category: decision.category,
    categoryRule: decision.rule,
    categorySetBy: decision.setBy,
  };
  const ownRule = match !== null && OWN_RULES.has(match.rule);
  // Hand choices always stay. The model's choice stays too, unless the user's own rule now applies;
  // checked in SQL so a classification saved at the same moment isn't lost.
  const keep = ownRule
    ? sql`${messages.categorySetBy} = 'user'`
    : sql`${messages.categorySetBy} in ('user', 'model')`;
  const keepOrUpdate = (column: keyof typeof sorted) =>
    sql`case when ${keep} then ${messages[column]} else excluded.${sql.identifier(
      { category: 'category', categoryRule: 'category_rule', categorySetBy: 'category_set_by' }[
        column
      ],
    )} end`;
  const inInbox = headers.labelIds.includes('INBOX');
  const values = {
    threadId: headers.threadId,
    fromName: headers.fromName,
    fromAddress: headers.fromAddress,
    toHeader: headers.toHeader,
    subject: headers.subject,
    snippet: headers.snippet,
    receivedAt: headers.receivedAt,
    labelIds: headers.labelIds,
    inInbox,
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
    .values({
      id: headers.id,
      ...values,
      ...sorted,
      leftInboxAt: inInbox ? null : now,
      classifyStatus: initialClassifyStatus(match, headers.labelIds, options.firstRun ?? false),
    })
    .onConflictDoUpdate({
      target: messages.id,
      set: {
        ...values,
        category: keepOrUpdate('category'),
        categoryRule: keepOrUpdate('categoryRule'),
        categorySetBy: keepOrUpdate('categorySetBy'),
        // Retention counts from when mail leaves the inbox, and starts over if it comes back.
        leftInboxAt: sql`case when excluded.in_inbox then null when ${messages.inInbox} then excluded.synced_at else ${messages.leftInboxAt} end`,
      },
    });
}

/**
 * Sorts stored mail again, after the rules or the user's settings change. Keeps hand choices, and
 * uses what the model already said rather than asking it again.
 */
export async function resortStoredMessages(db: Db) {
  const sort = await loadSortSettings(db);
  const rows = await db
    .select()
    .from(messages)
    .where(or(isNull(messages.categorySetBy), ne(messages.categorySetBy, 'user')));
  let changed = 0;
  for (const row of rows) {
    const decision = decideCategory(
      applyRules(row, sort),
      storedOpinion(row),
      sort.confidenceThreshold,
    );
    if (
      decision.category === row.category &&
      decision.rule === row.categoryRule &&
      decision.setBy === row.categorySetBy
    ) {
      continue;
    }
    await db
      .update(messages)
      .set({
        category: decision.category,
        categoryRule: decision.rule,
        categorySetBy: decision.setBy,
      })
      .where(
        and(
          eq(messages.id, row.id),
          or(isNull(messages.categorySetBy), ne(messages.categorySetBy, 'user')),
        ),
      );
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
    .set({ inInbox: false, syncedAt: now, leftInboxAt: now })
    .where(and(inArray(messages.id, ids), eq(messages.inInbox, true)));
}

/** Forgets messages that were permanently deleted in Gmail. */
export async function forgetMessages(db: Db, ids: string[]) {
  if (ids.length === 0) return;
  await db.delete(messages).where(inArray(messages.id, ids));
}
