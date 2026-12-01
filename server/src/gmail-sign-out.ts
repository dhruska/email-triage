import { OAuth2Client } from 'google-auth-library';
import { isMain, runCli, UserError } from './cli.js';
import { createKeychain, type Keychain } from './gmail/keychain.js';
import { revokeSignIn } from './gmail/oauth.js';

export interface SignOutDeps {
  keychain: Keychain;
  log: (text: string) => void;
  revoke?: (refreshToken: string) => Promise<boolean>;
}

const CONNECTIONS_URL = 'https://myaccount.google.com/connections';

/** Revokes the saved sign-in at Google and removes it from the Keychain. */
export async function signOut(deps: SignOutDeps) {
  const revoke = deps.revoke ?? ((token: string) => revokeSignIn(new OAuth2Client(), token));
  let saved;
  try {
    saved = await deps.keychain.load();
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await deps.keychain.clear();
    deps.log(
      `Removed an unreadable sign-in from the Keychain. To be sure Google no longer accepts it, ` +
        `remove Email Triage at ${CONNECTIONS_URL}`,
    );
    return;
  }
  if (!saved) {
    deps.log('You’re not signed in to Gmail, so there’s nothing to remove.');
    return;
  }

  const revoked = await revoke(saved.refreshToken);
  await deps.keychain.clear();
  deps.log(
    revoked
      ? 'Signed out. Google no longer accepts the sign-in, and it’s removed from the Keychain.'
      : `Removed the sign-in from the Keychain, but couldn’t reach Google to revoke it. Remove ` +
          `Email Triage at ${CONNECTIONS_URL} to be sure.`,
  );
}

if (isMain(import.meta.url)) {
  runCli(() => signOut({ keychain: createKeychain(), log: console.log }));
}
