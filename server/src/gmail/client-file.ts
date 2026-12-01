import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { UserError } from '../cli.js';
import { clientFilePath, displayPath, SETUP_DOC } from '../paths.js';

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
}

/** The OAuth client file is missing or isn't a usable Desktop client. */
export class ClientFileError extends UserError {
  override name = 'ClientFileError';
}

function problem(path: string, what: string, fix: string) {
  return new ClientFileError(
    `${what}\n  ${displayPath(path)}\n${fix} Steps: ${SETUP_DOC}`,
    'CLIENT_FILE',
  );
}

/** Google names downloads client_secret_<id>.json; spot one that hasn't been renamed yet. */
async function unrenamedDownload(path: string): Promise<string | undefined> {
  const names = await readdir(dirname(path)).catch(() => [] as string[]);
  return names.find((name) => /^client_secret_.+\.json$/.test(name));
}

/** Reads the Desktop OAuth client's ID and secret from the client file. */
export async function readClientFile(path = clientFilePath()): Promise<OAuthClientConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw problem(
        path,
        'Couldn’t read the Google OAuth client file at',
        'Check its permissions.',
      );
    }
    const download = await unrenamedDownload(path);
    const fix = download
      ? `There’s a ${download} in that folder; rename it to ${basename(path)}.`
      : 'Create a Desktop OAuth client and save its JSON there.';
    throw problem(path, 'Couldn’t find the Google OAuth client file at', fix);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw problem(path, 'The Google OAuth client file isn’t valid JSON:', 'Download it again.');
  }

  const file = (parsed ?? {}) as Record<string, unknown>;
  if (!file.installed && file.web) {
    throw problem(
      path,
      'The Google OAuth client file is for a Web application client:',
      'Create a client whose application type is Desktop app, and save its JSON there.',
    );
  }
  const installed = (file.installed ?? {}) as Record<string, unknown>;
  const { client_id: clientId, client_secret: clientSecret } = installed;
  if (
    typeof clientId !== 'string' ||
    !clientId ||
    typeof clientSecret !== 'string' ||
    !clientSecret
  ) {
    throw problem(
      path,
      'The Google OAuth client file doesn’t have a client ID and secret:',
      'Download the Desktop client’s JSON again.',
    );
  }
  return { clientId, clientSecret };
}
