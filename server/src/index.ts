import { buildApp } from './app.js';
import { createDb } from './db/client.js';
import {
  getApiPort,
  getDatabaseUrl,
  getHost,
  getPublicUrl,
  getSecureCookies,
  isProduction,
} from './env.js';

const { db } = createDb(getDatabaseUrl());
const host = getHost();
const app = buildApp(db, {
  logger: true,
  secureCookies: getSecureCookies(),
  publicUrl: getPublicUrl(),
  extraHosts: [host],
  // Production logs only startup, warnings and errors.
  logRequests: !isProduction(),
});

await app.listen({ port: getApiPort(), host });
