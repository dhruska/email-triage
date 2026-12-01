import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { createKeychain } from './gmail/keychain.js';
import { showInbox } from './gmail-inbox.js';
import {
  clientFileJson,
  fakeSecurity,
  gmailHandlers,
  google,
  savedSignIn,
  TOKEN_URL,
} from './test/google.js';

async function clientFile() {
  const path = join(await mkdtemp(join(tmpdir(), 'email-triage-inbox-')), 'client_secret.json');
  await writeFile(path, JSON.stringify(clientFileJson()));
  return path;
}

async function setUp(signIn = savedSignIn()) {
  const keychain = createKeychain(fakeSecurity().run);
  if (signIn) await keychain.save(signIn);
  const lines: string[] = [];
  return {
    keychain,
    lines,
    deps: {
      keychain,
      log: (text: string) => void lines.push(text),
      clientPath: await clientFile(),
      now: () => new Date('2026-12-01T16:00:00Z'),
    },
  };
}

describe('npm run gmail:inbox', () => {
  it('prints how long the sign-in has lasted and the ten newest subjects', async () => {
    google.use(
      http.post(TOKEN_URL, () => HttpResponse.json({ access_token: 'access', expires_in: 3599 })),
      ...gmailHandlers(),
    );
    const { deps, lines } = await setUp();
    await showInbox(deps);

    expect(lines[0]).toMatch(/^Signed in on 2026-11-2[23] \(8 days ago\)\.$/);
    expect(lines[1]).toBe('The 10 newest in the inbox:');
    expect(lines.slice(2)).toHaveLength(10);
    expect(lines[2]).toBe('  1. Staff PM role at Acme (remote)');
    expect(lines).toContain('  5. (no subject)');
  });

  it('saves a new refresh token when Google issues one', async () => {
    google.use(
      http.post(TOKEN_URL, () =>
        HttpResponse.json({
          access_token: 'access',
          refresh_token: 'rotated-refresh-token',
          expires_in: 3599,
        }),
      ),
      ...gmailHandlers(),
    );
    const { deps, keychain } = await setUp();
    await showInbox(deps);
    expect((await keychain.load())?.refreshToken).toBe('rotated-refresh-token');
  });

  it('says to sign in when nothing is saved', async () => {
    const { deps } = await setUp(null as never);
    await expect(showInbox(deps)).rejects.toThrow(
      /not signed in to Gmail yet.*npm run gmail:sign-in/,
    );
  });

  it('says to sign in again when the client file has changed', async () => {
    const { deps } = await setUp(
      savedSignIn({ clientId: 'another-client.apps.googleusercontent.com' }),
    );
    await expect(showInbox(deps)).rejects.toThrow(/different OAuth client/);
  });

  it('points to the setup doc when the client file is missing', async () => {
    const { deps } = await setUp();
    await expect(
      showInbox({ ...deps, clientPath: join(tmpdir(), 'nowhere', 'client_secret.json') }),
    ).rejects.toThrow(/docs\/google-cloud-setup\.md/);
  });

  it('exits 1 with the setup message when run with no client file', async () => {
    const home = await mkdtemp(join(tmpdir(), 'email-triage-home-'));
    const script = fileURLToPath(new URL('./gmail-inbox.ts', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', 'tsx', script], {
      env: { ...process.env, HOME: home },
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Couldn’t find the Google OAuth client file at');
    expect(result.stderr).toContain(
      '~/Library/Application Support/Email Triage/client_secret.json',
    );
    expect(result.stderr).toContain('docs/google-cloud-setup.md');
  });
});
