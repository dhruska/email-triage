import { UserError } from '../cli.js';
import type { Db } from '../db/client.js';
import type { GmailClient } from '../gmail/api.js';
import { syncOnce, type SyncOptions, type SyncResult } from './sync.js';
import { updateSyncState } from './store.js';

/** Problems that mean the connection itself has to be made again, such as a new sign-in. */
const RECONNECT_CODES = new Set([
  'SIGN_IN_EXPIRED',
  'NOT_SIGNED_IN',
  'CLIENT_CHANGED',
  'CLIENT_FILE',
]);

export interface Worker {
  /** Runs one sync, recording success or the problem for the app to show. */
  tick(): Promise<SyncResult | null>;
}

/**
 * Keeps a Gmail connection and syncs on each tick. Problems are recorded in sync_state for the
 * app to show; their messages never contain email text.
 */
export function createWorker(
  db: Db,
  connect: () => Promise<GmailClient>,
  options: SyncOptions & { log?: (text: string) => void } = {},
): Worker {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});
  let gmail: GmailClient | undefined;

  return {
    async tick() {
      try {
        gmail ??= await connect();
        const result = await syncOnce(db, gmail, options);
        await updateSyncState(db, { problemCode: null, problemMessage: null, problemAt: null });
        if (result.fetched > 0) log(`Synced: ${result.kind}, ${result.fetched} message(s) checked`);
        return result;
      } catch (error) {
        const known = error instanceof UserError;
        const code = known ? (error.code ?? 'PROBLEM') : 'UNEXPECTED';
        if (RECONNECT_CODES.has(code)) gmail = undefined;
        await updateSyncState(db, {
          problemCode: code,
          problemMessage: known
            ? error.message
            : 'Something went wrong while syncing. The worker’s log has details.',
          problemAt: now(),
        });
        log(
          `Sync didn’t finish (${code}): ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      }
    },
  };
}
