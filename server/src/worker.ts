import { createDb } from './db/client.js';
import { getDatabaseUrl, getFakeGmailUrl } from './env.js';
import { connectGmail } from './gmail/connection.js';
import { createKeychain } from './gmail/keychain.js';
import { createRateLimiter, WORKER_UNITS_PER_MINUTE } from './gmail/rate-limiter.js';
import { resortStoredMessages } from './sync/store.js';
import { createWorker } from './sync/worker.js';

/*
 * The worker: a separate process that syncs Gmail every minute, so a slow sync never holds up
 * the app. It logs counts and problems only, never email text.
 */

const MINUTE_MS = 60_000;
const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);

const { db, close } = createDb(getDatabaseUrl());
const limiter = createRateLimiter(WORKER_UNITS_PER_MINUTE);
const fakeGmailUrl = getFakeGmailUrl();
const worker = createWorker(
  db,
  () => connectGmail({ keychain: createKeychain(), limiter, fakeGmailUrl, warn: log }),
  { log },
);

let stopping = false;
let wake: (() => void) | undefined;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopping = true;
    wake?.();
  });
}

log(fakeGmailUrl ? `Worker started, using the fake Gmail at ${fakeGmailUrl}` : 'Worker started');
// The rules may have changed with an update, so stored mail is sorted again at startup.
const resorted = await resortStoredMessages(db);
if (resorted > 0) log(`Sorted ${resorted} stored message(s) again with the current rules`);
while (!stopping) {
  await worker.tick();
  await new Promise<void>((resolve) => {
    wake = resolve;
    setTimeout(resolve, MINUTE_MS);
  });
}
await close();
log('Worker stopped');
