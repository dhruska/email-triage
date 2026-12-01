import { sql } from 'drizzle-orm';
import Fastify, { LogController } from 'fastify';
import { UserError } from './cli.js';
import type { Db } from './db/client.js';
import type { LazyGmail } from './gmail/connection.js';
import { registerAuthRoutes, type AuthOptions } from './routes/auth.js';
import { registerMessageRoutes } from './routes/messages.js';
import { registerSyncRoutes } from './routes/sync.js';

interface AppOptions extends AuthOptions {
  logger?: boolean;
  /** Logs every request; production turns this off, so logs stay small. */
  logRequests?: boolean;
  /** Extra host names the app answers to, such as the address the dev server listens on. */
  extraHosts?: string[];
  /** Gmail, for reading and archiving. Connects on first use. */
  gmail?: LazyGmail;
}

/** Until Gmail is set up, Gmail routes explain how to sign in. */
const notConnected: LazyGmail = {
  get: () =>
    Promise.reject(new UserError('Email Triage isn’t connected to Gmail.', 'NOT_SIGNED_IN')),
  reset: () => {},
};

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

/** A Host header's name without its port, lowercased. */
function hostName(host: string): string {
  const value = host.toLowerCase();
  if (value.startsWith('[')) return value.slice(0, value.indexOf(']') + 1);
  return value.split(':')[0]!;
}

/**
 * The host names the app answers to: this machine, and its public address if it has one. Anything
 * else is refused, so a website can't reach the app by pointing its own name at this machine
 * (DNS rebinding).
 */
export function allowedHosts(options: { publicUrl?: string; extraHosts?: string[] }): Set<string> {
  const hosts = new Set(LOCAL_HOSTS);
  if (options.publicUrl) hosts.add(new URL(options.publicUrl).hostname.toLowerCase());
  for (const host of options.extraHosts ?? []) hosts.add(hostName(host));
  return hosts;
}

export function buildApp(db: Db, options: AppOptions = {}) {
  const app = Fastify({
    logger: options.logger ?? false,
    logController: new LogController({ disableRequestLogging: options.logRequests === false }),
    // Forwarded headers count only from this machine, such as Tailscale's HTTPS proxy, so nothing
    // else can claim a request came over HTTPS or from another host.
    trustProxy: ['127.0.0.1', '::1'],
  });

  const hosts = allowedHosts(options);
  app.addHook('onRequest', async (request, reply) => {
    if (!hosts.has(hostName(request.host))) {
      return reply.code(421).send({ message: 'This address isn’t one Email Triage answers to.' });
    }
  });

  // Every route is recorded, so a test can check each one requires signing in.
  const routes: { method: string; url: string }[] = [];
  app.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) routes.push({ method, url: route.url });
  });
  app.decorate('routeList', routes);

  // Registered before other routes, so its check runs before every one of them.
  registerAuthRoutes(app, db, options);

  app.get('/api/hello', async () => {
    await db.execute(sql`select 1`);
    return { message: 'Hello from Email Triage' };
  });

  registerSyncRoutes(app, db);
  registerMessageRoutes(app, db, options.gmail ?? notConnected);

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    routeList: { method: string; url: string }[];
  }
}
