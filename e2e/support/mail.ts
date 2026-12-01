import { OAuth2Client } from 'google-auth-library';
import postgres from 'postgres';
import { createDb } from '../../server/src/db/client';
import { createGmailClient } from '../../server/src/gmail/api';
import { syncOnce } from '../../server/src/sync/sync';
import { FAKE_GMAIL_PORT } from '../../playwright.config';

const FAKE_GMAIL = `http://127.0.0.1:${FAKE_GMAIL_PORT}`;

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

/** Runs one sync against the fake Gmail, as the worker would. */
export async function syncNow() {
  const { db, close } = createDb(testDatabaseUrl());
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: 'fake-gmail-token', expiry_date: Date.now() + 3_600_000 });
  try {
    await syncOnce(db, createGmailClient(auth, { rootUrl: `${FAKE_GMAIL}/` }));
  } finally {
    await close();
  }
}

/** Starts a test with the fake Gmail's sample mail, synced, and nothing else. */
export async function resetMail() {
  await control('reset');
  const sql = postgres(testDatabaseUrl(), { onnotice: () => {} });
  try {
    await sql`truncate messages, sync_state, vip_senders, sender_rules`;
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
