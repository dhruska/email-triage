import { createHash } from 'node:crypto';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { UserError } from '../cli.js';
import {
  google,
  REVOKE_URL,
  savedSignIn,
  signInTokens,
  testClient,
  TOKEN_URL,
} from '../test/google.js';
import {
  authorizedClient,
  createOAuthClient,
  finishSignIn,
  GMAIL_SCOPE,
  revokeSignIn,
  startSignIn,
} from './oauth.js';

const redirectUri = 'http://127.0.0.1:53682';

/** Answers the token endpoint, recording each request's form fields. */
function tokenEndpoint(body: object, status = 200) {
  const requests: URLSearchParams[] = [];
  google.use(
    http.post(TOKEN_URL, async ({ request }) => {
      requests.push(new URLSearchParams(await request.text()));
      return HttpResponse.json(body, { status });
    }),
  );
  return requests;
}

describe('startSignIn', () => {
  it('asks for offline Gmail access with PKCE and the given state', async () => {
    const oauth = createOAuthClient(testClient);
    const { url, codeVerifier } = await startSignIn(oauth, redirectUri, 'state-123');
    const parsed = new URL(url);
    const params = parsed.searchParams;

    expect(parsed.origin + parsed.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(params.get('client_id')).toBe(testClient.clientId);
    expect(params.get('redirect_uri')).toBe(redirectUri);
    expect(params.get('response_type')).toBe('code');
    expect(params.get('scope')).toBe(GMAIL_SCOPE);
    expect(params.get('access_type')).toBe('offline');
    expect(params.get('prompt')).toBe('consent');
    expect(params.get('state')).toBe('state-123');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toBe(
      createHash('sha256').update(codeVerifier).digest('base64url'),
    );
    expect(url).not.toContain(testClient.clientSecret);
  });
});

describe('finishSignIn', () => {
  const options = {
    code: 'code-from-google',
    codeVerifier: 'verifier',
    redirectUri,
    clientId: testClient.clientId,
  };
  const now = new Date('2026-12-01T12:00:00Z');

  it('trades the code and verifier for a refresh token to save', async () => {
    const requests = tokenEndpoint(signInTokens);
    const saved = await finishSignIn(createOAuthClient(testClient), options, now);

    expect(saved).toEqual({
      refreshToken: signInTokens.refresh_token,
      clientId: testClient.clientId,
      scope: GMAIL_SCOPE,
      signedInAt: '2026-12-01T12:00:00.000Z',
    });
    expect(Object.fromEntries(requests[0]!)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-from-google',
      code_verifier: 'verifier',
      redirect_uri: redirectUri,
      client_id: testClient.clientId,
      client_secret: testClient.clientSecret,
    });
  });

  it('refuses a response without a refresh token', async () => {
    tokenEndpoint({ ...signInTokens, refresh_token: undefined });
    await expect(finishSignIn(createOAuthClient(testClient), options)).rejects.toThrow(
      /didn’t return a lasting sign-in/,
    );
  });

  it('refuses a sign-in where Gmail access was unticked', async () => {
    tokenEndpoint({ ...signInTokens, scope: 'openid' });
    await expect(finishSignIn(createOAuthClient(testClient), options)).rejects.toThrow(
      /Gmail access wasn’t allowed/,
    );
  });

  it('explains a client Google doesn’t accept, without showing the secret', async () => {
    tokenEndpoint({ error: 'invalid_client', error_description: 'Unauthorized' }, 401);
    const error = await finishSignIn(createOAuthClient(testClient), options).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(UserError);
    expect((error as Error).message).toMatch(/Download the Desktop client’s JSON again/);
    expect((error as Error).message).not.toContain(testClient.clientSecret);
  });

  it('explains when Google can’t be reached', async () => {
    google.use(http.post(TOKEN_URL, () => HttpResponse.error()));
    await expect(finishSignIn(createOAuthClient(testClient), options)).rejects.toThrow(
      /Couldn’t reach Google/,
    );
  });
});

describe('authorizedClient', () => {
  it('gets access tokens with the saved refresh token', async () => {
    const requests = tokenEndpoint({ access_token: 'fresh-access-token', expires_in: 3599 });
    const onNew = vi.fn(async () => {});
    const { oauth, savesFinished } = authorizedClient(testClient, savedSignIn(), onNew);

    expect((await oauth.getAccessToken()).token).toBe('fresh-access-token');
    await savesFinished();
    expect(requests[0]!.get('grant_type')).toBe('refresh_token');
    expect(requests[0]!.get('refresh_token')).toBe(savedSignIn().refreshToken);
    expect(onNew).not.toHaveBeenCalled();
  });

  it('passes on a new refresh token when Google issues one', async () => {
    tokenEndpoint({
      access_token: 'fresh',
      refresh_token: 'rotated-refresh-token',
      expires_in: 3599,
    });
    const onNew = vi.fn(async () => {});
    const { oauth, savesFinished } = authorizedClient(testClient, savedSignIn(), onNew);

    await oauth.getAccessToken();
    await savesFinished();
    expect(onNew).toHaveBeenCalledWith('rotated-refresh-token');
  });
});

describe('revokeSignIn', () => {
  it('sends the token to Google’s revoke endpoint', async () => {
    const revoked: string[] = [];
    google.use(
      http.post(REVOKE_URL, async ({ request }) => {
        const url = new URL(request.url);
        const form = new URLSearchParams(await request.text());
        revoked.push(url.searchParams.get('token') ?? form.get('token') ?? '');
        return HttpResponse.json({});
      }),
    );
    expect(await revokeSignIn(createOAuthClient(testClient), 'old-refresh-token')).toBe(true);
    expect(revoked).toEqual(['old-refresh-token']);
  });

  it('counts a token Google already stopped accepting as revoked', async () => {
    google.use(
      http.post(REVOKE_URL, () => HttpResponse.json({ error: 'invalid_token' }, { status: 400 })),
    );
    expect(await revokeSignIn(createOAuthClient(testClient), 'gone')).toBe(true);
  });

  it('reports when Google can’t be reached', async () => {
    google.use(http.post(REVOKE_URL, () => HttpResponse.error()));
    expect(await revokeSignIn(createOAuthClient(testClient), 'token')).toBe(false);
  });
});
