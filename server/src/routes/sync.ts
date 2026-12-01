import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { countWaiting } from '../classify/store.js';
import { getSyncState } from '../sync/store.js';

/** How sync and sorting are going, for the app's status strip. */
export function registerSyncRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/sync', async () => {
    const [state, waiting] = await Promise.all([getSyncState(db), countWaiting(db)]);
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
      model: {
        /** Inbox mail waiting for the local model. */
        waiting,
        ready: state.modelReady,
        checkedAt: state.modelCheckedAt,
        problem: state.modelProblemCode
          ? {
              code: state.modelProblemCode,
              message: state.modelProblemMessage,
              at: state.modelProblemAt,
            }
          : null,
      },
    };
  });
}
