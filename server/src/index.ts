import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDb } from './db/client.js';
import {
  getApiPort,
  getDatabaseUrl,
  getFakeGmailUrl,
  getPushContact,
  getHost,
  getPublicUrl,
  getSecureCookies,
  getUpdateStateDir,
  getUpdaterLabel,
  isProduction,
} from './env.js';
import { connectGmail, lazyGmail } from './gmail/connection.js';
import { createKeychain } from './gmail/keychain.js';
import { createRateLimiter } from './gmail/rate-limiter.js';
import { fakeOneClick } from './unsubscribe/fake-one-click.js';
import { createKeychainSecret } from './gmail/keychain.js';
import { memoryStore, VAPID_ACCOUNT } from './push/keys.js';
import { createUpdater } from './update/updater.js';

/** The app's live reads share Gmail's per-user quota with the worker, which keeps to 5,000. */
const APP_UNITS_PER_MINUTE = 900;

const { db } = createDb(getDatabaseUrl());
const host = getHost();
const fakeGmailUrl = getFakeGmailUrl();
// A whole minute's units can go at once, so opening several emails in a row never waits. If that
// briefly overlaps the worker's use, Gmail's rate-limit errors are retried with backoff. The fake
// Gmail has no quota, so browser tests can open as many emails a minute as they like.
const limiter = fakeGmailUrl
  ? undefined
  : createRateLimiter(APP_UNITS_PER_MINUTE, undefined, APP_UNITS_PER_MINUTE);
const gmail = lazyGmail(() =>
  connectGmail({ keychain: createKeychain(), limiter, fakeGmailUrl, warn: console.warn }),
);
const app = buildApp(db, {
  gmail,
  // With the fake Gmail, one-click unsubscribes are recorded by it rather than sent anywhere.
  ...(fakeGmailUrl && { unsubscribe: { oneClick: fakeOneClick(fakeGmailUrl) } }),
  // Push signing keys live in the Keychain; with the fake Gmail, throwaway ones go to its fake push service.
  push: {
    keys: fakeGmailUrl ? memoryStore() : createKeychainSecret(VAPID_ACCOUNT),
    contact: getPushContact(),
    fakeOrigin: fakeGmailUrl,
  },
  logger: true,
  secureCookies: getSecureCookies(),
  publicUrl: getPublicUrl(),
  extraHosts: [host],
  // Settings' Update button, on the always-on Mac, where deploy/install-service.sh sets the label.
  updater: createUpdater({ label: getUpdaterLabel(), stateDir: getUpdateStateDir() }),
  // Production logs only startup, warnings and errors, and serves the built client.
  logRequests: !isProduction(),
  ...(isProduction() && {
    clientDir: fileURLToPath(new URL('../../client/dist', import.meta.url)),
  }),
});

await app.listen({ port: getApiPort(), host });
