import { createAsker } from './ask/asker.js';
import { removeOldQuestions, requeueInterrupted } from './ask/store.js';
import { createClassifier } from './classify/classifier.js';
import { clearOldText } from './classify/retention.js';
import { checkFollowUps } from './unsubscribe/follow-up.js';
import { localTimeZone } from './dates.js';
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
import { notifyAnswers } from './push/answers.js';
import { notifyNewAlerts } from './push/notify.js';
import { sendPush } from './push/send.js';
import { createRateLimiter, WORKER_UNITS_PER_MINUTE } from './gmail/rate-limiter.js';
import { createModelClient } from './model/ollama.js';
import { resortStoredMessages } from './sync/store.js';
import { createWorker } from './sync/worker.js';

/*
 * The worker: a separate process that syncs Gmail every minute, sorts new mail with the local
 * model, answers questions asked on the Ask tab and clears old text daily, so neither a slow sync nor a slow model holds up the app. Sync and sorting run side by
 * side and share one Gmail connection and rate limiter. It logs counts and problems only, never
 * email text.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** How often the model is checked again with nothing to sort, so Settings stays current. */
const MODEL_CHECK_MS = 10 * MINUTE_MS;
/** How often the worker looks for a new question when none is waiting. */
const ASK_POLL_MS = 2_000;
const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);

const { db, close } = createDb(getDatabaseUrl());
const limiter = createRateLimiter(WORKER_UNITS_PER_MINUTE);
const fakeGmailUrl = getFakeGmailUrl();
const ollamaUrl = getOllamaUrl();
const gmail = lazyGmail(() =>
  connectGmail({ keychain: createKeychain(), limiter, fakeGmailUrl, warn: log }),
);
const worker = createWorker(db, gmail, { log });
const model = createModelClient({ url: ollamaUrl });
const classifier = createClassifier(db, { gmail, model, modelName: getOllamaModel(), log });
const asker = createAsker(db, {
  gmail,
  model,
  modelName: getOllamaModel(),
  timeZone: localTimeZone(),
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
// Questions being answered when the worker last stopped are answered again.
const requeued = await requeueInterrupted(db);
if (requeued > 0) log(`Asking ${requeued} interrupted question(s) again`);

// Push signing keys: the Keychain's, or throwaway ones that go to the fake Gmail's push service.
const pushKeys = fakeGmailUrl ? memoryStore() : createKeychainSecret(VAPID_ACCOUNT);
const pushContact = getPushContact();

/** Sends a notification to a device, signed with the push keys. */
const sendToDevice = async (
  device: Parameters<typeof sendPush>[0],
  message: Parameters<typeof sendPush>[1],
) =>
  sendPush(device, message, {
    keys: await loadOrCreateVapidKeys(pushKeys),
    contact: pushContact,
    fakeOrigin: fakeGmailUrl,
  });

/** Sends notifications for Priority alerts that appeared since the last minute. */
async function notify() {
  try {
    const { notified } = await notifyNewAlerts(db, { now: new Date(), send: sendToDevice });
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
        const removed = await removeOldQuestions(db, new Date());
        if (removed > 0) log(`Removed ${removed} question(s) older than 6 months`);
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

async function askLoop() {
  while (!stopping) {
    let answered = false;
    try {
      answered = await asker.answerNext();
    } catch (error) {
      log(`Answering stopped unexpectedly (${error instanceof Error ? error.name : 'error'})`);
    }
    if (answered) {
      try {
        await notifyAnswers(db, { now: new Date(), send: sendToDevice });
      } catch (error) {
        log(`Couldn’t send a notification (${error instanceof Error ? error.name : 'error'})`);
      }
    }
    // Straight on to the next question, or a short wait so a new one is picked up quickly.
    if (!answered) await sleep(ASK_POLL_MS);
  }
}

await Promise.all([syncLoop(), classifyLoop(), askLoop()]);
await close();
log('Worker stopped');
