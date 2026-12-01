import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** App-wide settings, such as the password hash. Personal settings live here, never in code. */
export const settings = pgTable('settings', {
  key: text().primaryKey(),
  value: text().notNull(),
});

/** Signed-in devices. Only a hash of each session ID is stored; the ID itself is in the cookie. */
export const sessions = pgTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    device: text().notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('sessions_expires_at_idx').on(table.expiresAt)],
);

const tz = { withTimezone: true } as const;

/**
 * Inbox mail as synced from Gmail: headers and Gmail's snippet only. Full bodies are never stored;
 * they're fetched live when an email is opened. Rows stay after archiving, marked not in the inbox.
 */
export const messages = pgTable(
  'messages',
  {
    /** Gmail's message ID. */
    id: text().primaryKey(),
    threadId: text('thread_id').notNull(),
    fromName: text('from_name').notNull().default(''),
    fromAddress: text('from_address').notNull().default(''),
    toHeader: text('to_header').notNull().default(''),
    subject: text().notNull().default(''),
    snippet: text().notNull().default(''),
    receivedAt: timestamp('received_at', tz).notNull(),
    labelIds: text('label_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    inInbox: boolean('in_inbox').notNull(),
    unread: boolean().notNull(),
    listUnsubscribe: text('list_unsubscribe'),
    listUnsubscribePost: text('list_unsubscribe_post'),
    listId: text('list_id'),
    precedence: text(),
    autoSubmitted: text('auto_submitted'),
    /** One of CATEGORIES, or null for Unsorted. */
    category: text(),
    /** The rule that sorted it, such as list-unsubscribe; null when set by hand or Unsorted. */
    categoryRule: text('category_rule'),
    /** 'rule', or 'user' when chosen by hand. Rules never change a category set by hand. */
    categorySetBy: text('category_set_by'),
    syncedAt: timestamp('synced_at', tz).notNull().defaultNow(),
  },
  (table) => [
    index('messages_inbox_idx').on(table.inInbox, table.receivedAt),
    index('messages_from_idx').on(table.fromAddress),
    index('messages_category_idx').on(table.category),
  ],
);

/** Senders whose mail always goes to Needs you. Empty by default; edited in Settings. */
export const vipSenders = pgTable('vip_senders', {
  /** An address, or a whole domain written as @example.com. */
  match: text().primaryKey(),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
});

/** "Always put mail from this sender in this category." Empty by default. */
export const senderRules = pgTable('sender_rules', {
  /** An address, or a whole domain written as @example.com. */
  match: text().primaryKey(),
  category: text().notNull(),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
});

/** Where sync is up to, written by the worker and shown by the app. Always one row. */
export const syncState = pgTable(
  'sync_state',
  {
    id: integer().primaryKey().default(1),
    /** The signed-in Gmail address, shown in the app. */
    account: text(),
    /** Gmail's history position after the last sync; null until the first full sync finishes. */
    historyId: text('history_id'),
    /** Set when Gmail no longer has history from historyId, so the next sync lists the inbox. */
    fullSyncNeeded: boolean('full_sync_needed').notNull().default(true),
    backfillTotal: integer('backfill_total').notNull().default(0),
    backfillDone: integer('backfill_done').notNull().default(0),
    backfillStartedAt: timestamp('backfill_started_at', tz),
    backfillFinishedAt: timestamp('backfill_finished_at', tz),
    lastSyncedAt: timestamp('last_synced_at', tz),
    /** The last problem, such as SIGN_IN_EXPIRED, cleared by the next successful sync. */
    problemCode: text('problem_code'),
    problemMessage: text('problem_message'),
    problemAt: timestamp('problem_at', tz),
  },
  (table) => [check('sync_state_one_row', sql`${table.id} = 1`)],
);
