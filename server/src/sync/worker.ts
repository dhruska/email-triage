import { UserError } from '../cli.js';
import type { Db } from '../db/client.js';
import { RECONNECT_CODES, type LazyGmail } from '../gmail/connection.js';
import { syncOnce, type SyncOptions, type SyncResult } from './sync.js';
import { updateSyncState } from './store.js';

export interface Worker {
  /** Runs one sync, recording success or the problem for the app to show. */
  tick(): Promise<SyncResult | null>;
}

/**
 * Syncs on each tick, using a Gmail connection it shares with the classifier. Problems are recorded in sync_state for the
 * app to show; their messages never contain email text.
 */
export function createWorker(
  db: Db,
  gmail: LazyGmail,
  options: SyncOptions & { log?: (text: string) => void } = {},
): Worker {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});

  return {
    async tick() {
      try {
        const result = await syncOnce(db, await gmail.get(), options);
        await updateSyncState(db, { problemCode: null, problemMessage: null, problemAt: null });
        if (result.fetched > 0) log(`Synced: ${result.kind}, ${result.fetched} message(s) checked`);
        return result;
      } catch (error) {
        const known = error instanceof UserError;
        const code = known ? (error.code ?? 'PROBLEM') : 'UNEXPECTED';
        if (RECONNECT_CODES.has(code)) gmail.reset();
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
