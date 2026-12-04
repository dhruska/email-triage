import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.js';
import { buildToday } from '../today/today.js';

export interface TodayOptions {
  now?: () => Date;
  /** Defaults to the Mac's own. */
  timeZone?: string;
}

/** The Today page, worked out from the inbox each time it's asked for. */
export function registerTodayRoutes(app: FastifyInstance, db: Db, options: TodayOptions = {}) {
  const now = options.now ?? (() => new Date());

  app.get('/api/today', () => buildToday(db, now(), options.timeZone));
}
