import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { createKeychain } from './gmail/keychain.js';
import { signIn } from './gmail-sign-in.js';
import {
  clientFileJson,
  fakeSecurity,
  google,
  REVOKE_URL,
  savedSignIn,
  signInTokens,
  TOKEN_URL,
} from './test/google.js';

async function clientFile() {
  const path = join(await mkdtemp(join(tmpdir(), 'email-triage-sign-in-')), 'client_secret.json');
  await writeFile(path, JSON.stringify(clientFileJson()));
  return path;
}

/** Plays the browser: follows Google's redirect back to the listener with the given result. */
function browserThat(result: (state: string) => string) {
  return async (url: string) => {
    const params = new URL(url).searchParams;
    void fetch(`${params.get('redirect_uri')}/?${result(params.get('state')!)}`);
  };
}

describe('npm run gmail:sign-in', () => {
  it('signs in through the browser and saves the sign-in to the Keychain', async () => {
    google.use(http.post(TOKEN_URL, () => HttpResponse.json(signInTokens)));
    const keychain = createKeychain(fakeSecurity().run);
    const lines: string[] = [];

    await signIn({
      keychain,
      clientPath: await clientFile(),
      openBrowser: browserThat((state) => `state=${state}&code=code-from-google`),
      log: (text) => void lines.push(text),
      now: () => new Date('2026-12-01T12:00:00Z'),
    });

    expect(await keychain.load()).toMatchObject({
      refreshToken: signInTokens.refresh_token,
      signedInAt: '2026-12-01T12:00:00.000Z',
    });
    expect(lines.join('\n')).toContain('https://accounts.google.com/o/oauth2/v2/auth?');
    expect(lines.at(-1)).toMatch(/^Signed in\./);
  });

  it('revokes the sign-in it replaces', async () => {
    const revoked: string[] = [];
    google.use(
      http.post(TOKEN_URL, () => HttpResponse.json(signInTokens)),
      http.post(REVOKE_URL, async ({ request }) => {
        revoked.push(
          new URL(request.url).searchParams.get('token') ??
            new URLSearchParams(await request.text()).get('token') ??
            '',
        );
        return HttpResponse.json({});
      }),
    );
    const keychain = createKeychain(fakeSecurity().run);
    await keychain.save(savedSignIn());

    await signIn({
      keychain,
      clientPath: await clientFile(),
      openBrowser: browserThat((state) => `state=${state}&code=code-from-google`),
      log: () => {},
    });
    expect(revoked).toEqual([savedSignIn().refreshToken]);
  });

  it('saves nothing when the sign-in is cancelled in the browser', async () => {
    const keychain = createKeychain(fakeSecurity().run);
    await expect(
      signIn({
        keychain,
        clientPath: await clientFile(),
        openBrowser: browserThat((state) => `state=${state}&error=access_denied`),
        log: () => {},
      }),
    ).rejects.toThrow(/cancelled in the browser/);
    expect(await keychain.load()).toBeNull();
  });

  it('points to the setup doc before opening anything when the client file is missing', async () => {
    let opened = false;
    await expect(
      signIn({
        keychain: createKeychain(fakeSecurity().run),
        clientPath: join(tmpdir(), 'nowhere', 'client_secret.json'),
        openBrowser: async () => void (opened = true),
        log: () => {},
      }),
    ).rejects.toThrow(/docs\/google-cloud-setup\.md/);
    expect(opened).toBe(false);
  });
});
