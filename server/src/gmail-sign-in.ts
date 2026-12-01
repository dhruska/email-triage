import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { isMain, runCli } from './cli.js';
import { readClientFile } from './gmail/client-file.js';
import { createKeychain, type Keychain } from './gmail/keychain.js';
import { listenForRedirect } from './gmail/loopback.js';
import { createOAuthClient, finishSignIn, revokeSignIn, startSignIn } from './gmail/oauth.js';

export interface SignInDeps {
  keychain: Keychain;
  openBrowser: (url: string) => Promise<void>;
  log: (text: string) => void;
  clientPath?: string;
  listen?: typeof listenForRedirect;
  now?: () => Date;
}

/** Signs in to Gmail in the browser and saves the sign-in to the Keychain. */
export async function signIn(deps: SignInDeps) {
  const client = await readClientFile(deps.clientPath);
  const oauth = createOAuthClient(client);
  const state = randomBytes(24).toString('base64url');
  const listener = await (deps.listen ?? listenForRedirect)(state);
  try {
    const { url, codeVerifier } = await startSignIn(oauth, listener.redirectUri, state);
    deps.log(
      'Opening Google’s sign-in page in your browser. Choose the Gmail account to triage.\n' +
        `If it doesn’t open, go to:\n${url}\n`,
    );
    await deps.openBrowser(url).catch(() => {});

    const code = await listener.code;
    const signedIn = await finishSignIn(
      oauth,
      { code, codeVerifier, redirectUri: listener.redirectUri, clientId: client.clientId },
      deps.now?.(),
    );
    const previous = await deps.keychain.load().catch(() => null);
    await deps.keychain.save(signedIn);
    // Signing in again replaces the old sign-in, so stop Google accepting it.
    if (previous && previous.refreshToken !== signedIn.refreshToken) {
      await revokeSignIn(oauth, previous.refreshToken);
    }
  } finally {
    listener.close();
  }
  deps.log('Signed in. The sign-in is saved in your Keychain. Try: npm run gmail:inbox');
}

const openInBrowser = (url: string) =>
  new Promise<void>((resolve, reject) =>
    execFile('/usr/bin/open', [url], (error) => (error ? reject(error) : resolve())),
  );

if (isMain(import.meta.url)) {
  runCli(() =>
    signIn({ keychain: createKeychain(), openBrowser: openInBrowser, log: console.log }),
  );
}
