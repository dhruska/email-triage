import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { getSyncState } from '../sync/store.js';

/** How sync is going, for the app's status strip. */
export function registerSyncRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/sync', async () => {
    const state = await getSyncState(db);
    return {
      account: state.account,
      lastSyncedAt: state.lastSyncedAt,
      firstSyncDone: state.historyId !== null,
      backfill: {
        total: state.backfillTotal,
        done: state.backfillDone,
        startedAt: state.backfillStartedAt,
        finishedAt: state.backfillFinishedAt,
      },
      problem: state.problemCode
        ? { code: state.problemCode, message: state.problemMessage, at: state.problemAt }
        : null,
    };
  });
}
