import { OAuth2Client } from 'google-auth-library';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  GMAIL_URL,
  gmailHandlers,
  google,
  googleApiError,
  inbox,
  TOKEN_URL,
} from '../test/google.js';
import { createGmailClient } from './api.js';
import { SignInExpiredError } from './google-errors.js';

function signedInClient() {
  const oauth = new OAuth2Client({ clientId: 'id', clientSecret: 'secret' });
  oauth.setCredentials({ access_token: 'test-access-token', expiry_date: Date.now() + 3_600_000 });
  return oauth;
}

describe('newestInboxMessages', () => {
  it('lists the newest inbox messages, newest first, fetching only their subjects', async () => {
    const urls: URL[] = [];
    google.events.on('request:start', ({ request }) => void urls.push(new URL(request.url)));
    google.use(...gmailHandlers());

    const messages = await createGmailClient(signedInClient()).newestInboxMessages(10);
    google.events.removeAllListeners();

    expect(messages.map((m) => m.id)).toEqual([
      'm02',
      'm04',
      'm01',
      'm03',
      'm05',
      'm06',
      'm08',
      'm07',
      'm09',
      'm10',
    ]);
    expect(messages[0]).toEqual({
      id: 'm02',
      subject: 'Staff PM role at Acme (remote)',
      receivedAt: new Date('2026-11-30T11:30:00Z'),
    });
    expect(messages.find((m) => m.id === 'm05')?.subject).toBe('(no subject)');

    const list = urls.find((url) => url.pathname.endsWith('/messages'))!;
    expect(list.searchParams.get('labelIds')).toBe('INBOX');
    expect(list.searchParams.get('maxResults')).toBe('10');
    const gets = urls.filter((url) => /\/messages\/m\d+$/.test(url.pathname));
    expect(gets).toHaveLength(10);
    for (const get of gets) {
      expect(get.searchParams.get('format')).toBe('metadata');
      expect(get.searchParams.getAll('metadataHeaders')).toEqual(['Subject']);
    }
  });

  it('returns nothing for an empty inbox', async () => {
    google.use(...gmailHandlers([]));
    expect(await createGmailClient(signedInClient()).newestInboxMessages()).toEqual([]);
  });

  it('has enough messages to show only ten', () => {
    expect(inbox.length).toBeGreaterThan(10);
  });

  it.each([
    [
      googleApiError(403, 'accessNotConfigured', 'SERVICE_DISABLED'),
      /Gmail API isn’t enabled.*step 2/,
    ],
    [
      googleApiError(403, 'insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'),
      /doesn’t include Gmail access/,
    ],
    [googleApiError(429, 'rateLimitExceeded'), /rate limit/],
    [googleApiError(500, 'backendError'), /Gmail returned an error \(500\)/],
    [HttpResponse.error(), /Couldn’t reach Google/],
  ])('explains Gmail errors in plain terms (%#)', async (response, message) => {
    google.use(http.get(`${GMAIL_URL}/messages`, () => response));
    const gmail = createGmailClient(signedInClient(), { retry: { attempts: 1 } });
    await expect(gmail.newestInboxMessages()).rejects.toThrow(message);
  });

  it('asks to sign in again when Google no longer accepts the refresh token', async () => {
    google.use(
      http.post(TOKEN_URL, () =>
        HttpResponse.json(
          { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
          { status: 400 },
        ),
      ),
    );
    const oauth = new OAuth2Client({ clientId: 'id', clientSecret: 'secret' });
    oauth.setCredentials({ refresh_token: 'expired' });

    const error = await createGmailClient(oauth)
      .newestInboxMessages()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SignInExpiredError);
    expect((error as Error).message).toMatch(/expire after 7 days/);
    expect((error as Error).message).toMatch(/npm run gmail:sign-in/);
  });
});
