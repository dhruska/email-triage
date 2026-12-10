import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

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
    /** 'rule', 'model', or 'user' when chosen by hand. Nothing changes a category set by hand. */
    categorySetBy: text('category_set_by'),
    syncedAt: timestamp('synced_at', tz).notNull().defaultNow(),
    /** When it was last seen leaving the inbox; retention counts from here. */
    leftInboxAt: timestamp('left_inbox_at', tz),

    /** Whether the local model should read it: pending, done, skipped or failed. */
    classifyStatus: text('classify_status').notNull().default('skipped'),
    classifyAttempts: integer('classify_attempts').notNull().default(0),
    classifiedAt: timestamp('classified_at', tz),
    /** The model that read it, such as qwen3.6:35b. */
    classifiedWith: text('classified_with'),
    /** The model's category, kept even when it wasn't sure enough to use it. */
    modelCategory: text('model_category'),
    /** How sure the model was of modelCategory, from 0 to 1. */
    confidence: doublePrecision(),
    /** The model's one-line summary. Cleared after the retention period. */
    summary: text(),
    priority: boolean().notNull().default(false),
    deadline: date({ mode: 'string' }),
    amountValue: numeric('amount_value', { precision: 14, scale: 2 }),
    amountCurrency: text('amount_currency'),
    /** Details pulled out by the model, such as a recruiter's company and role. */
    extracted: jsonb(),
    /**
     * Reading job details for mail sorted as Recruiter by hand or by a sender rule: pending, done
     * or failed. Null when not needed.
     */
    recruiterStatus: text('recruiter_status'),
    /** The user corrected the recruiter details by hand; the model never overwrites them. */
    recruiterEdited: boolean('recruiter_edited').notNull().default(false),
    /** When its Priority alert was sent as a push notification, so it's sent only once. */
    pushedAt: timestamp('pushed_at', tz),
    /**
     * When you chose to keep it in the inbox: Today never suggests clearing it. Set on a whole
     * conversation at once; a later email in it isn't kept until you keep it too.
     */
    keptAt: timestamp('kept_at', tz),
    /** When its Priority alert was cleared without archiving; the email stays in the inbox. */
    alertDismissedAt: timestamp('alert_dismissed_at', tz),
  },
  (table) => [
    index('messages_inbox_idx').on(table.inInbox, table.receivedAt),
    index('messages_classify_idx').on(table.classifyStatus, table.receivedAt),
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
    /** The last problem with the local model, kept apart so a good Gmail sync doesn't clear it. */
    modelProblemCode: text('model_problem_code'),
    modelProblemMessage: text('model_problem_message'),
    modelProblemAt: timestamp('model_problem_at', tz),
    /** The model the worker last checked and is sorting with, for Settings. */
    modelReady: text('model_ready'),
    modelCheckedAt: timestamp('model_checked_at', tz),
  },
  (table) => [check('sync_state_one_row', sql`${table.id} = 1`)],
);

/**
 * Emails the user sorted by hand and saved as examples for the model. Only the sender, subject,
 * Gmail's snippet and the category: never the body. Kept until removed in Settings.
 */
export const learnedExamples = pgTable(
  'learned_examples',
  {
    id: serial().primaryKey(),
    /** The Gmail message it came from, so the same email isn't saved twice. */
    messageId: text('message_id').notNull().unique(),
    fromName: text('from_name').notNull().default(''),
    fromAddress: text('from_address').notNull(),
    subject: text().notNull().default(''),
    snippet: text().notNull().default(''),
    category: text().notNull(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  },
  (table) => [index('learned_examples_created_idx').on(table.createdAt)],
);

/**
 * What the user decided about a sender in the unsubscribe queue. Senders with no row are still
 * waiting for a decision. No email text: just the address, the decision and when.
 */
export const unsubscribeSenders = pgTable('unsubscribe_senders', {
  /** The sender's address, lowercased. */
  address: text().primaryKey(),
  /** unsubscribed, kept, snoozed, or ignoring (still sending 10 days after unsubscribing). */
  status: text().notNull(),
  /** How they were unsubscribed: one-click, link or mailto. */
  method: text(),
  decidedAt: timestamp('decided_at', tz).notNull().defaultNow(),
  /** When a snooze ends and the sender returns to the queue. */
  snoozedUntil: timestamp('snoozed_until', tz),
});

/**
 * Devices that get push notifications: the push address and encryption keys their browser gave.
 * Each belongs to the sign-in that turned it on, so signing out of that device turns it off.
 */
export const pushDevices = pgTable('push_devices', {
  id: serial().primaryKey(),
  /** The push service address, such as https://web.push.apple.com/…; unique per device. */
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  /** Such as "iPhone", from the browser; shown in Settings. */
  name: text().notNull().default(''),
  sessionIdHash: text('session_id_hash').references(() => sessions.idHash, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', tz),
});

/**
 * Questions asked on the Ask tab, queued for the worker, with their answers. Answers can quote
 * mail, so they're removed after 6 months, or sooner by hand. Email text read to answer is never
 * stored: only the steps taken (searches and counts), the answer and the emails it came from.
 */
export const questions = pgTable(
  'questions',
  {
    id: serial().primaryKey(),
    question: text().notNull(),
    /** queued, working, answered or failed. */
    status: text().notNull().default('queued'),
    /** What the worker has done so far, for the progress shown while it works. */
    steps: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    answer: text(),
    /** False when the answer is that the mail doesn't say. */
    found: boolean(),
    /** The emails the answer came from: Gmail IDs with their sender, subject and date. */
    sources: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Why it failed, in plain words, such as the model not running. */
    problem: text(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    startedAt: timestamp('started_at', tz),
    finishedAt: timestamp('finished_at', tz),
    /** When "Your answer is ready" was sent, so it's sent only once. */
    pushedAt: timestamp('pushed_at', tz),
  },
  (table) => [
    index('questions_status_idx').on(table.status, table.createdAt),
    index('questions_created_idx').on(table.createdAt),
  ],
);
