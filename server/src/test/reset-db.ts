import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';

/** Clears every table, for tests. Only ever used with the _test database. */
export async function resetDb(db: Db) {
  await db.execute(
    sql`truncate settings, sessions, messages, sync_state, vip_senders, sender_rules, learned_examples, unsubscribe_senders, push_devices, questions restart identity`,
  );
}
