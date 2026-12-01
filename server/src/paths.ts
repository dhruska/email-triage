import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where this app keeps local files that never go in the repo, such as the OAuth client file. */
export const appSupportDir = () =>
  join(homedir(), 'Library', 'Application Support', 'Email Triage');

/** The Desktop OAuth client file downloaded from Google Cloud; see docs/google-cloud-setup.md. */
export const clientFilePath = () => join(appSupportDir(), 'client_secret.json');

/** Shows a path with the home folder as ~, for messages. */
export function displayPath(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

export const SETUP_DOC = 'docs/google-cloud-setup.md';
