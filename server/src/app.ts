import { sql } from 'drizzle-orm';
import fastifyStatic from '@fastify/static';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import { UserError } from './cli.js';
import type { Db } from './db/client.js';
import type { LazyGmail } from './gmail/connection.js';
import { registerAskRoutes } from './routes/ask.js';
import { registerAuthRoutes, type AuthOptions } from './routes/auth.js';
import { registerTodayRoutes, type TodayOptions } from './routes/today.js';
import { registerLearningRoutes } from './routes/learning.js';
import { registerMessageRoutes } from './routes/messages.js';
import { registerPushRoutes, type PushRouteOptions } from './routes/push.js';
import { registerRecruiterRoutes } from './routes/recruiters.js';
import { memoryStore } from './push/keys.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerSyncRoutes } from './routes/sync.js';
import { registerUnsubscribeRoutes, type UnsubscribeRouteOptions } from './routes/unsubscribe.js';
import { registerVipRoutes } from './routes/vip.js';
import { registerUpdateRoutes } from './routes/update.js';
import { createUpdater, type Updater } from './update/updater.js';

interface AppOptions extends AuthOptions {
  /** The clock and time zone the Today page uses; tests fix them. */
  today?: TodayOptions;
  /** How one-click unsubscribe requests are sent, and the clock; tests and the fake Gmail set them. */
  unsubscribe?: UnsubscribeRouteOptions;
  /** Push notification keys and where they may go; tests use throwaway keys. */
  push?: PushRouteOptions;
  logger?: boolean;
  /** Logs every request; production turns this off, so logs stay small. */
  logRequests?: boolean;
  /** Extra host names the app answers to, such as the address the dev server listens on. */
  extraHosts?: string[];
  /** Gmail, for reading and archiving. Connects on first use. */
  gmail?: LazyGmail;
  /** The built client's folder. In production one server serves both the app and the API. */
  clientDir?: string;
  /** Settings' Update button. Without one, it's unavailable, as when developing. */
  updater?: Updater;
}

/**
 * The app's content policy: only its own scripts, and no framing by other sites. Images may come
 * from the internet only because the email reader's "Load images" needs it; the reader's sandboxed
 * frame adds its own stricter policy, which blocks them until asked.
 */
export const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https: http:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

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

  // Security headers on everything, including API responses and errors.
  app.addHook('onSend', async (_request, reply) => {
    reply.header('content-security-policy', CONTENT_POLICY);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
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
  registerLearningRoutes(app, db);
  registerSettingsRoutes(app, db);
  registerVipRoutes(app, db);
  registerRecruiterRoutes(app, db);
  registerAskRoutes(app, db);
  registerPushRoutes(
    app,
    db,
    options.push ?? { keys: memoryStore(), contact: 'mailto:email-triage@example.com' },
  );
  registerTodayRoutes(app, db, options.today);
  registerUnsubscribeRoutes(app, db, options.gmail ?? notConnected, options.unsubscribe);
  registerUpdateRoutes(app, options.updater ?? createUpdater());

  if (options.clientDir) serveClient(app, options.clientDir);

  return app;
}

/**
 * Serves the built app. Hashed assets are cached for good; everything else, including page
 * addresses such as /m/abc, gets index.html fresh, so updates show up right away.
 */
function serveClient(app: FastifyInstance, root: string) {
  app.register(fastifyStatic, {
    root,
    setHeaders: (reply, path) => {
      reply.header(
        'cache-control',
        path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });
  app.setNotFoundHandler((request, reply) => {
    if (request.method === 'GET' && !request.url.startsWith('/api/')) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).send({ message: 'Not found' });
  });
}

declare module 'fastify' {
  interface FastifyInstance {
    routeList: { method: string; url: string }[];
  }
}
