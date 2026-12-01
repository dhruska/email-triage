import { buildApp } from './app.js';
import { createDb } from './db/client.js';
import {
  getApiPort,
  getDatabaseUrl,
  getFakeGmailUrl,
  getHost,
  getPublicUrl,
  getSecureCookies,
  isProduction,
} from './env.js';
import { connectGmail, lazyGmail } from './gmail/connection.js';
import { createKeychain } from './gmail/keychain.js';
import { createRateLimiter } from './gmail/rate-limiter.js';

/** The app's live reads share Gmail's per-user quota with the worker, which keeps to 5,000. */
const APP_UNITS_PER_MINUTE = 900;

const { db } = createDb(getDatabaseUrl());
const host = getHost();
const limiter = createRateLimiter(APP_UNITS_PER_MINUTE);
const fakeGmailUrl = getFakeGmailUrl();
const gmail = lazyGmail(() =>
  connectGmail({ keychain: createKeychain(), limiter, fakeGmailUrl, warn: console.warn }),
);
const app = buildApp(db, {
  gmail,
  logger: true,
  secureCookies: getSecureCookies(),
  publicUrl: getPublicUrl(),
  extraHosts: [host],
  // Production logs only startup, warnings and errors.
  logRequests: !isProduction(),
});

await app.listen({ port: getApiPort(), host });
