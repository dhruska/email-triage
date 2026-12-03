import type { FastifyInstance } from 'fastify';
import { UserError } from '../cli.js';
import type { Updater } from '../update/updater.js';
import { HttpError } from './http-error.js';

const NOT_AVAILABLE =
  'Updating from the app works only on the always-on Mac, once deploy/update.sh has run there.';

async function orHttpError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof UserError) throw new HttpError(502, error.message, 'UPDATE');
    throw error;
  }
}

/** Settings' App version section: which version is running, what's new, and the Update button. */
export function registerUpdateRoutes(
  app: FastifyInstance,
  updater: Updater,
  now: () => Date = () => new Date(),
) {
  app.get('/api/update', async () => {
    const [current, running, status] = await Promise.all([
      updater.current(),
      updater.running(),
      updater.status(),
    ]);
    return { available: updater.available, logPath: updater.logPath, current, running, status };
  });

  app.post('/api/update/check', async () => {
    if (!updater.available) throw new HttpError(409, NOT_AVAILABLE, 'UPDATE_NOT_AVAILABLE');
    const pending = await orHttpError(() => updater.check());
    return { current: await updater.current(), pending };
  });

  app.post('/api/update/start', async () => {
    if (!updater.available) throw new HttpError(409, NOT_AVAILABLE, 'UPDATE_NOT_AVAILABLE');
    if (await updater.running()) {
      throw new HttpError(409, 'An update is already running.', 'UPDATE_RUNNING');
    }
    if ((await orHttpError(() => updater.pending())).length === 0) {
      throw new HttpError(409, 'There’s nothing new to update to.', 'UP_TO_DATE');
    }
    // Whole seconds, like the times deploy/update.sh records, so the app can tell when its
    // update has begun.
    const requestedAt = new Date(Math.floor(now().getTime() / 1000) * 1000).toISOString();
    await orHttpError(() => updater.start());
    return { requestedAt };
  });
}
