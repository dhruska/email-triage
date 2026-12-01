import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { messages, syncState } from '../db/schema.js';
import type { MessageHeaders } from '../gmail/api.js';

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

/** Saves a message's headers, labels and snippet. Bodies are never stored. */
export async function saveMessage(db: Db, headers: MessageHeaders, now: Date) {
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
    .values({ id: headers.id, ...values })
    .onConflictDoUpdate({ target: messages.id, set: values });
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
