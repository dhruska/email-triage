import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, CONTENT_POLICY } from './app.js';
import { createDb } from './db/client.js';
import { getTestDatabaseUrl } from './env.js';

const { db, close } = createDb(getTestDatabaseUrl());
let clientDir: string;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  // A stand-in for the built client: index.html and one hashed asset.
  clientDir = await mkdtemp(join(tmpdir(), 'email-triage-client-'));
  await mkdir(join(clientDir, 'assets'));
  await writeFile(join(clientDir, 'index.html'), '<!doctype html><title>Email Triage</title>');
  await writeFile(join(clientDir, 'assets', 'index-abc123.js'), 'console.log(1);');
  app = buildApp(db, { clientDir });
});

afterAll(async () => {
  await app.close();
  await close();
  await rm(clientDir, { recursive: true });
});

const get = (url: string) => app.inject({ method: 'GET', url });

describe('serving the built app', () => {
  it('serves the app, fresh each time, at its own address and every page address', async () => {
    for (const url of ['/', '/m/18c000000001', '/?c=newsletters', '/login']) {
      const response = await get(url);
      expect(response.statusCode, url).toBe(200);
      expect(response.body).toContain('<title>Email Triage</title>');
      expect(response.headers['cache-control']).toBe('no-cache');
    }
  });

  it('lets browsers keep hashed assets for good', async () => {
    const response = await get('/assets/index-abc123.js');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('sends security headers with everything, including the API', async () => {
    for (const url of ['/', '/api/hello', '/api/messages']) {
      const response = await get(url);
      expect(response.headers['content-security-policy'], url).toBe(CONTENT_POLICY);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['x-frame-options']).toBe('DENY');
    }
    expect(CONTENT_POLICY).toContain("script-src 'self'");
    expect(CONTENT_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_POLICY).not.toContain('unsafe-eval');
  });

  it('still requires signing in for the API, and doesn’t answer unknown API addresses with the app', async () => {
    expect((await get('/api/messages')).statusCode).toBe(401);
    const open = buildApp(db, { clientDir, requireLogin: false });
    const missing = await open.inject({ method: 'GET', url: '/api/nothing-here' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ message: 'Not found' });
    await open.close();
  });
});
