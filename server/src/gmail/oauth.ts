import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { keepSecret, UserError } from '../cli.js';
import type { OAuthClientConfig } from './client-file.js';
import { googleErrorDetails } from './google-errors.js';

/**
 * Read, label and archive. It can't permanently delete; it technically allows sending, so the app
 * simply has no code that sends. See CLAUDE.md.
 */
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

/** What's kept in the Keychain after signing in. */
export interface SavedSignIn {
  refreshToken: string;
  /** The OAuth client the token was issued to; a different client file means signing in again. */
  clientId: string;
  scope: string;
  /** ISO timestamp, to tell how long a sign-in has lasted (Testing projects expire in 7 days). */
  signedInAt: string;
}

export function createOAuthClient(config: OAuthClientConfig): OAuth2Client {
  keepSecret(config.clientSecret);
  return new OAuth2Client({ clientId: config.clientId, clientSecret: config.clientSecret });
}

/** Builds Google's sign-in URL, with PKCE so an intercepted code is useless on its own. */
export async function startSignIn(oauth: OAuth2Client, redirectUri: string, state: string) {
  const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
  const url = oauth.generateAuthUrl({
    access_type: 'offline',
    // Always show the consent screen, so Google always returns a refresh token.
    prompt: 'consent',
    scope: [GMAIL_SCOPE],
    state,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });
  return { url, codeVerifier };
}

/** Trades the code from Google's redirect for tokens, and checks they're usable. */
export async function finishSignIn(
  oauth: OAuth2Client,
  options: { code: string; codeVerifier: string; redirectUri: string; clientId: string },
  now = new Date(),
): Promise<SavedSignIn> {
  let tokens;
  try {
    ({ tokens } = await oauth.getToken({
      code: options.code,
      codeVerifier: options.codeVerifier,
      redirect_uri: options.redirectUri,
    }));
  } catch (error) {
    const { status, oauthError } = googleErrorDetails(error);
    if (status === undefined) {
      throw new UserError(
        'Couldn’t reach Google to finish signing in. Check the internet connection and try again.',
      );
    }
    if (oauthError === 'invalid_client' || oauthError === 'unauthorized_client') {
      throw new UserError(
        'Google didn’t accept the OAuth client in client_secret.json. Download the Desktop ' +
          'client’s JSON again.',
      );
    }
    throw new UserError(
      `Google didn’t accept the sign-in (${oauthError ?? status}). Run npm run gmail:sign-in again.`,
    );
  }
  keepSecret(tokens.access_token);
  keepSecret(tokens.refresh_token);

  if (!tokens.refresh_token) {
    throw new UserError(
      'Google didn’t return a lasting sign-in. Run npm run gmail:sign-in again. If it keeps ' +
        'happening, remove Email Triage at https://myaccount.google.com/connections first.',
    );
  }
  const scope = tokens.scope ?? '';
  if (!scope.split(' ').includes(GMAIL_SCOPE)) {
    throw new UserError(
      'Gmail access wasn’t allowed, so nothing was saved. Run npm run gmail:sign-in again and ' +
        'allow Gmail access on Google’s consent screen.',
    );
  }
  return {
    refreshToken: tokens.refresh_token,
    clientId: options.clientId,
    scope,
    signedInAt: now.toISOString(),
  };
}

/**
 * An OAuth client that gets access tokens from the saved sign-in. If Google issues a new refresh
 * token, it's passed to onNewRefreshToken; await savesFinished() before exiting.
 */
export function authorizedClient(
  config: OAuthClientConfig,
  saved: SavedSignIn,
  onNewRefreshToken: (refreshToken: string) => Promise<void>,
) {
  const oauth = createOAuthClient(config);
  keepSecret(saved.refreshToken);
  oauth.setCredentials({ refresh_token: saved.refreshToken });

  const saves: Promise<void>[] = [];
  oauth.on('tokens', (tokens) => {
    keepSecret(tokens.access_token);
    if (tokens.refresh_token && tokens.refresh_token !== saved.refreshToken) {
      keepSecret(tokens.refresh_token);
      saves.push(onNewRefreshToken(tokens.refresh_token));
    }
  });
  return { oauth, savesFinished: async () => void (await Promise.all(saves)) };
}

/** Tells Google to stop accepting the token. Returns false if Google couldn't be reached. */
export async function revokeSignIn(oauth: OAuth2Client, refreshToken: string): Promise<boolean> {
  keepSecret(refreshToken);
  try {
    await oauth.revokeToken(refreshToken);
    return true;
  } catch (error) {
    // invalid_token means Google already stopped accepting it, which is the goal.
    const { oauthError } = googleErrorDetails(error);
    return oauthError === 'invalid_token';
  }
}
