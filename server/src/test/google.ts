import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { OAuth2Client } from 'google-auth-library';
import { createGmailClient } from '../gmail/api.js';
import type { OAuthClientConfig } from '../gmail/client-file.js';
import type { RunSecurity } from '../gmail/keychain.js';
import { GMAIL_SCOPE, type SavedSignIn } from '../gmail/oauth.js';

/*
 * A fake Google for tests. Every test file shares it, and any request it has no handler for fails,
 * so tests never reach the real Google. All mail here is made up: Acme, at example.com.
 */
export const google = setupServer();

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GMAIL_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';

export const testClient: OAuthClientConfig = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
};

/** What Google's Download JSON button gives for a Desktop app client. */
export function clientFileJson(kind: 'installed' | 'web' = 'installed') {
  return {
    [kind]: {
      client_id: testClient.clientId,
      project_id: 'email-triage-test',
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      token_uri: TOKEN_URL,
      auth_provider_x509_cert_url: 'https://www.googleapis.com/oauth2/v1/certs',
      client_secret: testClient.clientSecret,
      redirect_uris: ['http://localhost'],
    },
  };
}

export const signInTokens = {
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_in: 3599,
  scope: GMAIL_SCOPE,
  token_type: 'Bearer',
};

export function savedSignIn(overrides: Partial<SavedSignIn> = {}): SavedSignIn {
  return {
    refreshToken: 'test-saved-refresh-token',
    clientId: testClient.clientId,
    scope: GMAIL_SCOPE,
    signedInAt: '2026-11-23T15:00:00.000Z',
    ...overrides,
  };
}

export interface FakeMessage {
  id: string;
  subject?: string;
  receivedAt: string;
}

/** Twelve made-up inbox messages, deliberately not in date order. */
export const inbox: FakeMessage[] = [
  { id: 'm01', subject: 'Your Acme order has shipped', receivedAt: '2026-11-30T09:00:00Z' },
  { id: 'm02', subject: 'Staff PM role at Acme (remote)', receivedAt: '2026-11-30T11:30:00Z' },
  { id: 'm03', subject: 'Acme Weekly: 5 tips for winter', receivedAt: '2026-11-29T08:00:00Z' },
  { id: 'm04', subject: 'Receipt for your Acme payment', receivedAt: '2026-11-30T10:15:00Z' },
  { id: 'm05', receivedAt: '2026-11-28T18:45:00Z' },
  { id: 'm06', subject: 'New sign-in to your Acme account', receivedAt: '2026-11-28T07:20:00Z' },
  { id: 'm07', subject: 'Your Acme statement is ready', receivedAt: '2026-11-27T12:00:00Z' },
  { id: 'm08', subject: 'Field trip form due Friday', receivedAt: '2026-11-27T16:30:00Z' },
  { id: 'm09', subject: 'Acme sale ends tonight', receivedAt: '2026-11-26T20:00:00Z' },
  { id: 'm10', subject: 'Dinner Saturday?', receivedAt: '2026-11-26T09:10:00Z' },
  { id: 'm11', subject: 'Acme order delivered', receivedAt: '2026-11-25T14:00:00Z' },
  { id: 'm12', subject: 'Welcome to Acme', receivedAt: '2026-11-24T10:00:00Z' },
];

/** Gmail's messages.list and messages.get, as Gmail answers them with format=metadata. */
export function gmailHandlers(messages: FakeMessage[] = inbox) {
  const newestFirst = [...messages].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  return [
    http.get(`${GMAIL_URL}/messages`, ({ request }) => {
      const max = Number(new URL(request.url).searchParams.get('maxResults') ?? 100);
      const page = newestFirst.slice(0, max);
      return HttpResponse.json({
        ...(page.length > 0 && { messages: page.map(({ id }) => ({ id, threadId: `t-${id}` })) }),
        resultSizeEstimate: page.length,
      });
    }),
    http.get(`${GMAIL_URL}/messages/:id`, ({ params }) => {
      const message = messages.find(({ id }) => id === params.id);
      if (!message) return HttpResponse.json({ error: { code: 404 } }, { status: 404 });
      return HttpResponse.json({
        id: message.id,
        threadId: `t-${message.id}`,
        labelIds: ['INBOX'],
        internalDate: String(Date.parse(message.receivedAt)),
        payload: {
          headers:
            message.subject === undefined ? [] : [{ name: 'Subject', value: message.subject }],
        },
      });
    }),
  ];
}

/** A Google API error body, such as Gmail's when the API isn't enabled. */
export function googleApiError(status: number, reason: string, detailReason?: string) {
  return HttpResponse.json(
    {
      error: {
        code: status,
        message: 'Made-up error message',
        errors: [{ message: 'Made-up error message', domain: 'global', reason }],
        ...(detailReason && {
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: detailReason }],
        }),
      },
    },
    { status },
  );
}

/** An in-memory stand-in for macOS's `security` command, recording every call. */
export function fakeSecurity() {
  const items = new Map<string, string>();
  const calls: Array<{ args: string[]; input?: string }> = [];
  const key = (args: string[]) => `${args[args.indexOf('-s') + 1]}|${args[args.indexOf('-a') + 1]}`;
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  const notFound = { code: 44, stdout: '', stderr: 'The specified item could not be found.' };

  const run: RunSecurity = async (args, input) => {
    calls.push({ args, input });
    if (args[0] === '-i') {
      const match = /^add-generic-password -U -s "([^"]*)" -a "([^"]*)" -w "([^"]*)"\n$/.exec(
        input ?? '',
      );
      if (match) items.set(`${match[1]}|${match[2]}`, match[3]!);
      return ok();
    }
    if (args[0] === 'find-generic-password') {
      const value = items.get(key(args));
      return value === undefined ? notFound : ok(`${value}\n`);
    }
    if (args[0] === 'delete-generic-password') return items.delete(key(args)) ? ok() : notFound;
    return { code: 1, stdout: '', stderr: 'unknown command' };
  };
  return { run, items, calls };
}

/** Answers every Gmail API request from this fake mailbox. */
export function useFakeMailbox(mailbox: import('../fake-gmail/mailbox.js').FakeMailbox) {
  google.use(
    http.all('https://gmail.googleapis.com/gmail/v1/*', ({ request }) => mailbox.handle(request)),
  );
}

/** A Gmail client with a made-up access token, retrying instantly, for use with the fake. */
export function testGmailClient() {
  const oauth = new OAuth2Client({ clientId: 'id', clientSecret: 'secret' });
  oauth.setCredentials({ access_token: 'test-access-token', expiry_date: Date.now() + 3_600_000 });
  return createGmailClient(oauth, {
    retry: { attempts: 3, clock: { now: () => 0, sleep: async () => {} } },
  });
}
