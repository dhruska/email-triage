import { createClassifier } from './classify/classifier.js';
import { clearOldText } from './classify/retention.js';
import { checkFollowUps } from './unsubscribe/follow-up.js';
import { createDb } from './db/client.js';
import {
  getDatabaseUrl,
  getFakeGmailUrl,
  getOllamaModel,
  getOllamaUrl,
  getPushContact,
} from './env.js';
import { connectGmail, lazyGmail } from './gmail/connection.js';
import { createKeychain, createKeychainSecret } from './gmail/keychain.js';
import { loadOrCreateVapidKeys, memoryStore, VAPID_ACCOUNT } from './push/keys.js';
import { notifyNewAlerts } from './push/notify.js';
import { sendPush } from './push/send.js';
import { createRateLimiter, WORKER_UNITS_PER_MINUTE } from './gmail/rate-limiter.js';
import { createModelClient } from './model/ollama.js';
import { resortStoredMessages } from './sync/store.js';
import { createWorker } from './sync/worker.js';

/*
 * The worker: a separate process that syncs Gmail every minute, sorts new mail with the local
 * model and clears old text daily, so neither a slow sync nor a slow model holds up the app. Sync and sorting run side by
 * side and share one Gmail connection and rate limiter. It logs counts and problems only, never
 * email text.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** How often the model is checked again with nothing to sort, so Settings stays current. */
const MODEL_CHECK_MS = 10 * MINUTE_MS;
const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);

const { db, close } = createDb(getDatabaseUrl());
const limiter = createRateLimiter(WORKER_UNITS_PER_MINUTE);
const fakeGmailUrl = getFakeGmailUrl();
const ollamaUrl = getOllamaUrl();
const gmail = lazyGmail(() =>
  connectGmail({ keychain: createKeychain(), limiter, fakeGmailUrl, warn: log }),
);
const worker = createWorker(db, gmail, { log });
const classifier = createClassifier(db, {
  gmail,
  model: createModelClient({ url: ollamaUrl }),
  modelName: getOllamaModel(),
  log,
});

let stopping = false;
const sleepers = new Set<() => void>();
/** Waits for `ms`, or less if woken early by new mail or by stopping. */
function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      sleepers.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    sleepers.add(done);
  });
}
const wakeAll = () => [...sleepers].forEach((wake) => wake());
let wakeClassifier: (() => void) | undefined;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopping = true;
    wakeAll();
  });
}

log(fakeGmailUrl ? `Worker started, using the fake Gmail at ${fakeGmailUrl}` : 'Worker started');
log(`Sorting with Ollama at ${ollamaUrl}`);
// The rules may have changed with an update, so stored mail is sorted again at startup.
const resorted = await resortStoredMessages(db);
if (resorted > 0) log(`Sorted ${resorted} stored message(s) again with the current rules`);

// Push signing keys: the Keychain's, or throwaway ones that go to the fake Gmail's push service.
const pushKeys = fakeGmailUrl ? memoryStore() : createKeychainSecret(VAPID_ACCOUNT);
const pushContact = getPushContact();

/** Sends notifications for Priority alerts that appeared since the last minute. */
async function notify() {
  try {
    const { notified } = await notifyNewAlerts(db, {
      now: new Date(),
      send: async (device, message) =>
        sendPush(device, message, {
          keys: await loadOrCreateVapidKeys(pushKeys),
          contact: pushContact,
          fakeOrigin: fakeGmailUrl,
        }),
    });
    if (notified > 0) log(`Sent notifications for ${notified} Priority alert(s)`);
  } catch (error) {
    log(`Couldn’t send notifications (${error instanceof Error ? error.name : 'error'})`);
  }
}

async function syncLoop() {
  let lastCleared = 0;
  while (!stopping) {
    const result = await worker.tick();
    if (result && result.fetched > 0) wakeClassifier?.();
    // New alerts, including ones the model found last minute and bills newly due.
    await notify();
    // Once a day: clear the summaries and snippets of mail archived past the retention period,
    // and check whether senders you unsubscribed from are still sending.
    if (Date.now() - lastCleared > DAY_MS) {
      try {
        const cleared = await clearOldText(db, new Date());
        if (cleared > 0) log(`Cleared the text of ${cleared} email(s) past the retention period`);
        // And: senders still sending more than 10 days after you unsubscribed.
        const ignoring = await checkFollowUps(db, new Date());
        if (ignoring.length > 0)
          log(`${ignoring.length} sender(s) kept sending after unsubscribing`);
        lastCleared = Date.now();
      } catch (error) {
        log(`Couldn’t run the daily cleanup (${error instanceof Error ? error.name : 'error'})`);
      }
    }
    await sleep(MINUTE_MS);
  }
}

async function classifyLoop() {
  let lastCheck = 0;
  while (!stopping) {
    try {
      const { sorted } = await classifier.drain(() => stopping);
      if (sorted === 0 && Date.now() - lastCheck > MODEL_CHECK_MS) {
        await classifier.checkModel();
        lastCheck = Date.now();
      }
    } catch (error) {
      log(`Sorting stopped unexpectedly (${error instanceof Error ? error.name : 'error'})`);
    }
    // Sleeps until the next sync brings mail, or a minute, whichever comes first.
    await new Promise<void>((resolve) => {
      wakeClassifier = resolve;
      void sleep(MINUTE_MS).then(resolve);
    });
    wakeClassifier = undefined;
  }
}

await Promise.all([syncLoop(), classifyLoop()]);
await close();
log('Worker stopped');
