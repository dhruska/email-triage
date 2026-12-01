import { spawn } from 'node:child_process';
import { keepSecret, UserError } from '../cli.js';
import type { SavedSignIn } from './oauth.js';

export interface SecurityResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs macOS's `security` command, optionally feeding it input. */
export type RunSecurity = (args: string[], input?: string) => Promise<SecurityResult>;

export const runSecurity: RunSecurity = (args, input) =>
  new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/security', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    child.stdin.end(input ?? '');
  });

/** `security` exits with 44 when no matching item exists. */
const NOT_FOUND = 44;

export const KEYCHAIN_SERVICE = 'Email Triage';
const ACCOUNT = 'gmail-refresh-token';

function encode(signIn: SavedSignIn) {
  return Buffer.from(JSON.stringify({ v: 1, ...signIn }), 'utf8').toString('base64');
}

function decode(value: string): SavedSignIn | null {
  try {
    const data = JSON.parse(Buffer.from(value.trim(), 'base64').toString('utf8')) as Record<
      string,
      unknown
    >;
    const { refreshToken, clientId, scope, signedInAt } = data;
    if (
      data.v !== 1 ||
      typeof refreshToken !== 'string' ||
      typeof clientId !== 'string' ||
      typeof scope !== 'string' ||
      typeof signedInAt !== 'string'
    ) {
      return null;
    }
    return { refreshToken, clientId, scope, signedInAt };
  } catch {
    return null;
  }
}

/**
 * Keeps the Gmail sign-in in the login Keychain. The token is passed to `security` on its input,
 * never as an argument, because other processes can see a command's arguments.
 */
export function createKeychain(run: RunSecurity = runSecurity, service = KEYCHAIN_SERVICE) {
  const item = ['-s', service, '-a', ACCOUNT];

  async function load(): Promise<SavedSignIn | null> {
    const result = await run(['find-generic-password', ...item, '-w']);
    if (result.code === NOT_FOUND) return null;
    if (result.code !== 0) {
      throw new UserError(
        'Couldn’t read the Gmail sign-in from the Keychain. Is the Mac unlocked?',
      );
    }
    const signIn = decode(result.stdout);
    if (!signIn) {
      throw new UserError(
        'The Gmail sign-in saved in the Keychain can’t be read. Sign in again: npm run gmail:sign-in',
      );
    }
    keepSecret(signIn.refreshToken);
    return signIn;
  }

  async function save(signIn: SavedSignIn): Promise<void> {
    keepSecret(signIn.refreshToken);
    // Interactive mode reads the command from input. Base64 has no spaces or quotes to escape.
    const command = `add-generic-password -U -s "${service}" -a "${ACCOUNT}" -w "${encode(signIn)}"\n`;
    await run(['-i'], command);
    // Interactive mode doesn't reliably report failures, so read the item back to confirm it.
    const stored = await load().catch(() => null);
    if (
      !stored ||
      stored.refreshToken !== signIn.refreshToken ||
      stored.clientId !== signIn.clientId ||
      stored.signedInAt !== signIn.signedInAt
    ) {
      throw new UserError('Couldn’t save the Gmail sign-in to the Keychain. Is the Mac unlocked?');
    }
  }

  /** Removes the saved sign-in. Returns false if there wasn't one. */
  async function clear(): Promise<boolean> {
    const result = await run(['delete-generic-password', ...item]);
    if (result.code === NOT_FOUND) return false;
    if (result.code !== 0) {
      throw new UserError(
        'Couldn’t remove the Gmail sign-in from the Keychain. Is the Mac unlocked?',
      );
    }
    return true;
  }

  return { load, save, clear };
}

export type Keychain = ReturnType<typeof createKeychain>;

/**
 * Another secret kept in the login Keychain under the app's name, such as the push signing key.
 * Like the Gmail sign-in, the value goes to `security` on its input, never as an argument. The
 * value is base64, so it has no spaces or quotes to escape.
 */
export function createKeychainSecret(
  account: string,
  run: RunSecurity = runSecurity,
  service = KEYCHAIN_SERVICE,
) {
  const item = ['-s', service, '-a', account];

  async function load(): Promise<string | null> {
    const result = await run(['find-generic-password', ...item, '-w']);
    if (result.code === NOT_FOUND) return null;
    if (result.code !== 0)
      throw new UserError('Couldn’t read from the Keychain. Is the Mac unlocked?');
    const value = result.stdout.trim();
    keepSecret(value);
    return value;
  }

  async function save(value: string): Promise<void> {
    if (!/^[A-Za-z0-9+/=_-]+$/.test(value)) throw new Error('Keychain values must be base64.');
    keepSecret(value);
    await run(['-i'], `add-generic-password -U -s "${service}" -a "${account}" -w "${value}"\n`);
    if ((await load().catch(() => null)) !== value) {
      throw new UserError('Couldn’t save to the Keychain. Is the Mac unlocked?');
    }
  }

  return { load, save };
}

export type KeychainSecret = ReturnType<typeof createKeychainSecret>;
