import { OAuth2Client } from 'google-auth-library';
import { UserError } from '../cli.js';
import { createGmailClient, type GmailClient } from './api.js';
import { readClientFile } from './client-file.js';
import type { Keychain } from './keychain.js';
import { authorizedClient } from './oauth.js';
import type { RateLimiter } from './rate-limiter.js';

export interface ConnectOptions {
  keychain: Keychain;
  limiter?: RateLimiter;
  clientPath?: string;
  /** Uses the fake Gmail server at this address instead of Google; see getFakeGmailUrl. */
  fakeGmailUrl?: string;
  /** Reports problems that shouldn't stop the app, such as failing to save a new token. */
  warn?: (message: string) => void;
}

/** A Gmail client using the sign-in saved by `npm run gmail:sign-in`, or the fake Gmail. */
export async function connectGmail(options: ConnectOptions): Promise<GmailClient> {
  if (options.fakeGmailUrl) {
    const fake = new OAuth2Client();
    fake.setCredentials({
      access_token: 'fake-gmail-token',
      expiry_date: Date.now() + 365 * 86_400_000,
    });
    return createGmailClient(fake, { rootUrl: options.fakeGmailUrl, limiter: options.limiter });
  }

  const client = await readClientFile(options.clientPath);
  const saved = await options.keychain.load();
  if (!saved) {
    throw new UserError(
      'Email Triage isn’t signed in to Gmail. On the Mac running it, run npm run gmail:sign-in.',
      'NOT_SIGNED_IN',
    );
  }
  if (saved.clientId !== client.clientId) {
    throw new UserError(
      'The saved Gmail sign-in is for a different OAuth client than client_secret.json. On the ' +
        'Mac running Email Triage, run npm run gmail:sign-in again.',
      'CLIENT_CHANGED',
    );
  }
  const { oauth } = authorizedClient(client, saved, (refreshToken) =>
    options.keychain.save({ ...saved, refreshToken }).catch(() => {
      options.warn?.('Couldn’t save the new Gmail token Google issued; the old one still works.');
    }),
  );
  return createGmailClient(oauth, { limiter: options.limiter });
}

/** Problems that mean the connection itself has to be made again, such as a new sign-in. */
export const RECONNECT_CODES = new Set([
  'SIGN_IN_EXPIRED',
  'NOT_SIGNED_IN',
  'CLIENT_CHANGED',
  'CLIENT_FILE',
]);

/**
 * Connects on first use and keeps the connection. If a call fails because the sign-in changed or
 * expired, call reset() so the next use connects again.
 */
export function lazyGmail(connect: () => Promise<GmailClient>) {
  let pending: Promise<GmailClient> | undefined;
  return {
    get(): Promise<GmailClient> {
      pending ??= connect().catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
      return pending;
    },
    reset() {
      pending = undefined;
    },
  };
}

export type LazyGmail = ReturnType<typeof lazyGmail>;
