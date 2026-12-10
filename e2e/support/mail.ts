import { OAuth2Client } from 'google-auth-library';
import postgres from 'postgres';
import { createDb } from '../../server/src/db/client';
import { createAsker } from '../../server/src/ask/asker';
import { createClassifier } from '../../server/src/classify/classifier';
import { createGmailClient } from '../../server/src/gmail/api';
import { lazyGmail } from '../../server/src/gmail/connection';
import { DEFAULT_MODEL } from '../../server/src/model/names';
import { createModelClient } from '../../server/src/model/ollama';
import { syncOnce } from '../../server/src/sync/sync';
import { notifyNewAlerts } from '../../server/src/push/notify';
import { sendPush } from '../../server/src/push/send';
import webpush from 'web-push';
import { FAKE_GMAIL_PORT, FAKE_OLLAMA_PORT } from '../../playwright.config';

const FAKE_GMAIL = `http://127.0.0.1:${FAKE_GMAIL_PORT}`;
const FAKE_OLLAMA = `http://127.0.0.1:${FAKE_OLLAMA_PORT}`;

function testDatabaseUrl() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !/_test(\?|$)/.test(url)) throw new Error('TEST_DATABASE_URL must end in _test');
  return url;
}

async function control(path: string, body: object = {}) {
  const response = await fetch(`${FAKE_GMAIL}/control/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Fake Gmail ${path} failed: ${await response.text()}`);
  return response.json();
}

function fakeGmailClient() {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: 'fake-gmail-token', expiry_date: Date.now() + 3_600_000 });
  return createGmailClient(auth, { rootUrl: `${FAKE_GMAIL}/` });
}

/** Runs one sync against the fake Gmail, as the worker would. */
export async function syncNow() {
  const { db, close } = createDb(testDatabaseUrl());
  try {
    await syncOnce(db, fakeGmailClient());
  } finally {
    await close();
  }
}

/** Sorts waiting mail with the fake Ollama, as the worker would. */
export async function classifyNow() {
  const { db, close } = createDb(testDatabaseUrl());
  try {
    const gmail = fakeGmailClient();
    await createClassifier(db, {
      gmail: lazyGmail(async () => gmail),
      model: createModelClient({ url: FAKE_OLLAMA }),
      modelName: DEFAULT_MODEL,
    }).drain();
  } finally {
    await close();
  }
}

/** Answers waiting Ask questions with the fake Ollama, as the worker would. */
export async function answerNow() {
  const { db, close } = createDb(testDatabaseUrl());
  try {
    const gmail = fakeGmailClient();
    const asker = createAsker(db, {
      gmail: lazyGmail(async () => gmail),
      model: createModelClient({ url: FAKE_OLLAMA }),
      modelName: DEFAULT_MODEL,
      timeZone: 'America/Chicago',
    });
    while (await asker.answerNext()) {
      // Every waiting question, oldest first.
    }
  } finally {
    await close();
  }
}

async function ollamaControl(path: string, body: object = {}) {
  const response = await fetch(`${FAKE_OLLAMA}/control/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Fake Ollama ${path} failed: ${await response.text()}`);
}

/** Makes the fake Ollama go offline, answer badly, or work again. */
export const setOllamaMode = (mode: 'ok' | 'offline' | 'bad-reply') =>
  ollamaControl('mode', { mode });

/** Makes the fake Ollama answer this way for subjects containing `subject`. */
export const answerFor = (subject: string, category: string, confidence: number) =>
  ollamaControl('answer', { subject, category, confidence });

/** Starts a test with the fake Gmail's sample mail, synced, and nothing else. */
export async function resetMail() {
  await control('reset');
  await ollamaControl('reset');
  const sql = postgres(testDatabaseUrl(), { onnotice: () => {} });
  try {
    await sql`truncate messages, sync_state, vip_senders, sender_rules, learned_examples, unsubscribe_senders, push_devices, questions`;
    await sql`delete from settings where key <> 'password_hash'`;
  } finally {
    await sql.end();
  }
  await syncNow();
}

/** A message's labels in the fake Gmail, to check what the app changed there. */
export async function gmailLabels(id: string): Promise<string[]> {
  const response = await fetch(`${FAKE_GMAIL}/control/labels?id=${encodeURIComponent(id)}`);
  return ((await response.json()) as { labels: string[] }).labels;
}

/** The ID of the stored message with this subject. */
export async function idOf(subject: string): Promise<string> {
  const sql = postgres(testDatabaseUrl(), { onnotice: () => {} });
  try {
    const [row] = await sql`select id from messages where subject = ${subject}`;
    if (!row) throw new Error(`No message “${subject}”`);
    return row.id as string;
  } finally {
    await sql.end();
  }
}

export const deliver = (message?: object) => control('deliver', message ? { message } : {});

/** One-click unsubscribe links the app sent, recorded by the fake Gmail instead of the internet. */
export async function oneClicks(): Promise<string[]> {
  const response = await fetch(`${FAKE_GMAIL}/control/one-clicks`);
  return ((await response.json()) as { links: string[] }).links;
}

/** The fake push service's address for a made-up device. */
export const fakePushEndpoint = (name: string) => `${FAKE_GMAIL}/push/${name}`;

/** Notifications the app sent to the fake push service: sizes only, since they're encrypted. */
export async function pushes(): Promise<
  Array<{ path: string; bytes: number; signed: boolean; encrypted: boolean }>
> {
  const response = await fetch(`${FAKE_GMAIL}/control/pushes`);
  return ((await response.json()) as { pushes: [] }).pushes;
}

/** Sends notifications for new Priority alerts, as the worker does each minute. */
export async function notifyNow() {
  const { db, close } = createDb(testDatabaseUrl());
  const keys = webpush.generateVAPIDKeys();
  try {
    return await notifyNewAlerts(db, {
      now: new Date(),
      send: (device, message) =>
        sendPush(device, message, {
          keys,
          contact: 'mailto:email-triage@example.com',
          fakeOrigin: `${FAKE_GMAIL}/`,
        }),
    });
  } finally {
    await close();
  }
}
