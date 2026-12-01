import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clientFileJson, testClient } from '../test/google.js';
import { ClientFileError, readClientFile } from './client-file.js';

async function folder() {
  return mkdtemp(join(tmpdir(), 'email-triage-client-'));
}

describe('readClientFile', () => {
  it('reads a Desktop client’s ID and secret', async () => {
    const path = join(await folder(), 'client_secret.json');
    await writeFile(path, JSON.stringify(clientFileJson()));
    expect(await readClientFile(path)).toEqual(testClient);
  });

  it('says where the file goes and points to the setup doc when it’s missing', async () => {
    const path = join(await folder(), 'client_secret.json');
    const error = await readClientFile(path).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ClientFileError);
    expect((error as ClientFileError).code).toBe('CLIENT_FILE');
    expect((error as Error).message).toContain('Couldn’t find the Google OAuth client file');
    expect((error as Error).message).toContain(path);
    expect((error as Error).message).toContain('docs/google-cloud-setup.md');
  });

  it('suggests renaming a download that kept Google’s file name', async () => {
    const dir = await folder();
    await writeFile(join(dir, 'client_secret_123-abc.apps.googleusercontent.com.json'), '{}');
    await expect(readClientFile(join(dir, 'client_secret.json'))).rejects.toThrow(
      /rename it to client_secret\.json/,
    );
  });

  it('asks for a Desktop client when given a Web client', async () => {
    const path = join(await folder(), 'client_secret.json');
    await writeFile(path, JSON.stringify(clientFileJson('web')));
    await expect(readClientFile(path)).rejects.toThrow(/Desktop app/);
  });

  it('explains a file that isn’t JSON or has no ID and secret', async () => {
    const path = join(await folder(), 'client_secret.json');
    await writeFile(path, 'not json');
    await expect(readClientFile(path)).rejects.toThrow(/isn’t valid JSON/);
    await writeFile(path, JSON.stringify({ installed: { client_id: 'only-an-id' } }));
    await expect(readClientFile(path)).rejects.toThrow(/doesn’t have a client ID and secret/);
  });
});
