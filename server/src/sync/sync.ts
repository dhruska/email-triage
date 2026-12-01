import type { Db } from '../db/client.js';
import { HistoryExpiredError, type GmailClient } from '../gmail/api.js';
import {
  forgetMessages,
  getSyncState,
  loadSortSettings,
  markOutOfInbox,
  saveMessage,
  storedIds,
  storedInboxIds,
  updateSyncState,
} from './store.js';

export interface SyncOptions {
  now?: () => Date;
  /** Header fetches in flight at once; the rate limiter sets the real pace. */
  concurrency?: number;
  /** How often a full sync saves its progress, in messages. */
  progressEvery?: number;
}

export interface SyncResult {
  kind: 'full' | 'changes';
  fetched: number;
}

/** Runs `work` on every item, at most `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  });
  await Promise.all(runners);
}

/**
 * Lists the whole inbox and fetches headers for anything not stored yet. Runs the first time, and
 * whenever Gmail no longer has history from the last position. Progress is saved as it goes, and
 * a sync that stops partway picks up where it left off.
 */
async function fullSync(db: Db, gmail: GmailClient, options: Required<SyncOptions>) {
  const now = options.now;
  // The position is taken before listing, so changes made during the sync are caught next time.
  const profile = await gmail.profile();

  const inbox: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = await gmail.inboxPage(pageToken);
    inbox.push(...page.ids);
    pageToken = page.nextPageToken;
  } while (pageToken);

  const inInbox = new Set(inbox);
  const stored = await storedInboxIds(db);
  await markOutOfInbox(
    db,
    [...stored].filter((id) => !inInbox.has(id)),
    now(),
  );
  const toFetch = inbox.filter((id) => !stored.has(id));

  await updateSyncState(db, {
    account: profile.emailAddress,
    backfillTotal: toFetch.length,
    backfillDone: 0,
    backfillStartedAt: now(),
    backfillFinishedAt: null,
  });

  const sort = await loadSortSettings(db);
  // The first run decides which of the existing inbox goes to the model; see initialClassifyStatus.
  const firstRun = (await getSyncState(db)).historyId === null;
  let done = 0;
  await eachLimited(toFetch, options.concurrency, async (id) => {
    const headers = await gmail.messageHeaders(id);
    if (headers) await saveMessage(db, headers, now(), sort, { firstRun });
    done += 1;
    if (done % options.progressEvery === 0) await updateSyncState(db, { backfillDone: done });
  });

  await updateSyncState(db, {
    historyId: profile.historyId,
    fullSyncNeeded: false,
    backfillDone: done,
    backfillFinishedAt: now(),
    lastSyncedAt: now(),
  });
  return { kind: 'full', fetched: toFetch.length } satisfies SyncResult;
}

/** Fetches what changed since the last sync: new mail, label changes and deletions. */
async function changesSync(
  db: Db,
  gmail: GmailClient,
  historyId: string,
  options: Required<SyncOptions>,
) {
  const changes = await gmail.changesSince(historyId);
  const known = await storedIds(db, changes.ids);
  const sort = await loadSortSettings(db);

  const gone: string[] = [];
  await eachLimited(changes.ids, options.concurrency, async (id) => {
    const headers = await gmail.messageHeaders(id);
    if (!headers) {
      gone.push(id);
      return;
    }
    // Mail outside the inbox, such as sent mail, matters only if it was in the inbox before.
    if (headers.labelIds.includes('INBOX') || known.has(id)) {
      await saveMessage(db, headers, options.now(), sort);
    }
  });
  await forgetMessages(db, gone);

  await updateSyncState(db, { historyId: changes.historyId, lastSyncedAt: options.now() });
  return { kind: 'changes', fetched: changes.ids.length } satisfies SyncResult;
}

/** Brings the database up to date with Gmail. */
export async function syncOnce(
  db: Db,
  gmail: GmailClient,
  options: SyncOptions = {},
): Promise<SyncResult> {
  const settings: Required<SyncOptions> = {
    now: options.now ?? (() => new Date()),
    concurrency: options.concurrency ?? 8,
    progressEvery: options.progressEvery ?? 25,
  };
  const state = await getSyncState(db);
  if (state.fullSyncNeeded || !state.historyId) return fullSync(db, gmail, settings);
  try {
    return await changesSync(db, gmail, state.historyId, settings);
  } catch (error) {
    if (!(error instanceof HistoryExpiredError)) throw error;
    await updateSyncState(db, { fullSyncNeeded: true });
    return fullSync(db, gmail, settings);
  }
}
