import webpush from 'web-push';
import { keepSecret } from '../cli.js';

/*
 * The VAPID key pair that signs push requests (RFC 8292). Made once, by the app itself: no account
 * with Apple or anyone else. The private key lives in the macOS Keychain, like the Gmail sign-in;
 * against the fake Gmail, each process keeps a throwaway pair in memory.
 */

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export interface SecretStore {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
}

export const VAPID_ACCOUNT = 'push-vapid-keys';

const encode = (keys: VapidKeys) => Buffer.from(JSON.stringify(keys), 'utf8').toString('base64');

function decode(value: string): VapidKeys | null {
  try {
    const data = JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as Partial<VapidKeys>;
    return typeof data.publicKey === 'string' && typeof data.privateKey === 'string'
      ? { publicKey: data.publicKey, privateKey: data.privateKey }
      : null;
  } catch {
    return null;
  }
}

/** A store that forgets on restart, for the fake Gmail and tests. */
export function memoryStore(): SecretStore {
  let value: string | null = null;
  return {
    load: async () => value,
    save: async (next) => {
      value = next;
    },
  };
}

/** The saved keys, or null when there are none yet. */
export async function loadVapidKeys(store: SecretStore): Promise<VapidKeys | null> {
  const stored = await store.load();
  const keys = stored ? decode(stored) : null;
  if (keys) keepSecret(keys.privateKey);
  return keys;
}

/** The saved keys, making and saving a pair the first time. */
export async function loadOrCreateVapidKeys(store: SecretStore): Promise<VapidKeys> {
  const existing = await loadVapidKeys(store);
  if (existing) return existing;
  const keys = webpush.generateVAPIDKeys();
  keepSecret(keys.privateKey);
  await store.save(encode(keys));
  return keys;
}
