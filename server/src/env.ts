import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MODEL } from './model/names.js';

// Variables already set in the environment take precedence over the .env file.
config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required; see .env.example`);
  return value;
}

export const getDatabaseUrl = () => required('DATABASE_URL');

export function getTestDatabaseUrl() {
  const url = required('TEST_DATABASE_URL');
  // Tests clear every table, so never let them run against a real database.
  if (!/_test(\?|$)/.test(url)) {
    throw new Error('TEST_DATABASE_URL must point at a database whose name ends in _test');
  }
  return url;
}

export const getApiPort = () => Number(process.env.API_PORT ?? 4740);

/** Where the server listens. Only this machine by default; Tailscale's proxy is in front. */
export const getHost = () => process.env.HOST || '127.0.0.1';

/** In production, the server also serves the built client. */
export const isProduction = () => process.env.NODE_ENV === 'production';

/** Marks the session cookie HTTPS-only; set when the app is reached over HTTPS. */
export const getSecureCookies = () => process.env.SECURE_COOKIES === 'true';

/** The app's address on the tailnet, such as https://mail.example.ts.net. */
export const getPublicUrl = () => process.env.PUBLIC_URL || undefined;

/**
 * The fake Gmail server's address, for development and browser tests. When set, the app uses the
 * fake's made-up mail instead of signing in to Google. It must be on this machine.
 */
export function getFakeGmailUrl(): string | undefined {
  const url = process.env.FAKE_GMAIL_URL;
  if (!url) return undefined;
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error('FAKE_GMAIL_URL must point at this machine, such as http://127.0.0.1:4741/');
  }
  return url.endsWith('/') ? url : `${url}/`;
}

/**
 * Who runs this server, which push services ask for in each request's signature (RFC 8292): a
 * mailto: or https: address. Defaults to a placeholder, so nothing about the owner is sent.
 */
export function getPushContact(): string {
  const contact = process.env.PUSH_CONTACT?.trim() || 'mailto:email-triage@example.com';
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(contact)) {
    throw new Error('PUSH_CONTACT must be a mailto: or https: address.');
  }
  return contact;
}

/**
 * The launchd label of the job that runs deploy/update.sh, which deploy/install-service.sh gives
 * the web app. Unset when developing, so Settings' Update button works only on the always-on Mac.
 */
export function getUpdaterLabel(): string | undefined {
  const label = process.env.UPDATER_LABEL?.trim();
  if (!label) return undefined;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label)) {
    throw new Error('UPDATER_LABEL must be a launchd label, such as com.emailtriage.updater.');
  }
  return label;
}

/**
 * Where deploy/update.sh records its progress and lock. Tests of the script set it, so they leave
 * the real app's files alone.
 */
export const getUpdateStateDir = () => process.env.UPDATE_STATE_DIR || undefined;

/** Folders that nightly backups go to, separated by colons; see docs/self-hosting.md. */
export const getBackupDirsSetting = () => process.env.BACKUP_DIRS;

/** Where Postgres's command line tools are; Homebrew's Postgres 17 by default. */
export const getPgBin = () => process.env.PG_BIN || undefined;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Ollama's address. It must be on this machine, so email text never leaves it; to use another
 * Mac's Ollama while developing, forward it to a local port over SSH.
 */
/**
 * The Ollama model that sorts mail, set on the Mac in .env and read when the worker starts. The
 * model client checks the name and refuses cloud models.
 */
export const getOllamaModel = () => process.env.OLLAMA_MODEL?.trim() || DEFAULT_MODEL;

export function getOllamaUrl(): string {
  const url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('OLLAMA_URL isn’t a valid address, such as http://127.0.0.1:11434');
  }
  if (!LOOPBACK.has(parsed.hostname) || !['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(
      'OLLAMA_URL must point at this machine, such as http://127.0.0.1:11434, so email text ' +
        'never leaves it',
    );
  }
  return parsed.origin;
}
