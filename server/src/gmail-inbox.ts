import { isMain, runCli, UserError } from './cli.js';
import { createGmailClient } from './gmail/api.js';
import { readClientFile } from './gmail/client-file.js';
import { createKeychain, type Keychain } from './gmail/keychain.js';
import { authorizedClient } from './gmail/oauth.js';

export interface InboxDeps {
  keychain: Keychain;
  log: (text: string) => void;
  clientPath?: string;
  now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Prints the subjects of the 10 newest messages in the inbox. */
export async function showInbox(deps: InboxDeps) {
  const client = await readClientFile(deps.clientPath);
  const saved = await deps.keychain.load();
  if (!saved) {
    throw new UserError('You’re not signed in to Gmail yet. Sign in: npm run gmail:sign-in');
  }
  if (saved.clientId !== client.clientId) {
    throw new UserError(
      'The saved sign-in is for a different OAuth client than client_secret.json. Sign in ' +
        'again: npm run gmail:sign-in',
    );
  }

  const { oauth, savesFinished } = authorizedClient(client, saved, (refreshToken) =>
    deps.keychain.save({ ...saved, refreshToken }),
  );
  const messages = await createGmailClient(oauth).newestInboxMessages(10);
  await savesFinished();

  const signedInAt = new Date(saved.signedInAt);
  const days = Math.floor(((deps.now?.() ?? new Date()).getTime() - signedInAt.getTime()) / DAY_MS);
  const date = signedInAt.toLocaleDateString('en-CA');
  deps.log(`Signed in on ${date} (${days === 1 ? '1 day' : `${days} days`} ago).`);

  if (messages.length === 0) {
    deps.log('The inbox is empty.');
    return;
  }
  deps.log(`The ${messages.length} newest in the inbox:`);
  messages.forEach((message, index) =>
    deps.log(`${String(index + 1).padStart(3)}. ${message.subject}`),
  );
}

if (isMain(import.meta.url)) {
  runCli(() => showInbox({ keychain: createKeychain(), log: console.log }));
}
