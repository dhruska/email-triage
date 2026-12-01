import { describe, expect, it, vi } from 'vitest';
import { createKeychain, KEYCHAIN_SERVICE } from './gmail/keychain.js';
import { signOut } from './gmail-sign-out.js';
import { fakeSecurity, savedSignIn } from './test/google.js';

async function setUp() {
  const security = fakeSecurity();
  const keychain = createKeychain(security.run);
  const lines: string[] = [];
  return { security, keychain, lines, log: (text: string) => void lines.push(text) };
}

describe('npm run gmail:sign-out', () => {
  it('revokes the sign-in at Google and removes it from the Keychain', async () => {
    const { keychain, lines, log } = await setUp();
    await keychain.save(savedSignIn());
    const revoke = vi.fn(async () => true);

    await signOut({ keychain, log, revoke });
    expect(revoke).toHaveBeenCalledWith(savedSignIn().refreshToken);
    expect(await keychain.load()).toBeNull();
    expect(lines[0]).toMatch(/^Signed out\./);
  });

  it('still removes the sign-in when Google can’t be reached, and says how to finish', async () => {
    const { keychain, lines, log } = await setUp();
    await keychain.save(savedSignIn());
    await signOut({ keychain, log, revoke: async () => false });
    expect(await keychain.load()).toBeNull();
    expect(lines[0]).toContain('https://myaccount.google.com/connections');
  });

  it('says so when there’s nothing to remove', async () => {
    const { keychain, lines, log } = await setUp();
    await signOut({ keychain, log, revoke: vi.fn() });
    expect(lines[0]).toMatch(/not signed in/);
  });

  it('removes a saved value it can’t read', async () => {
    const { security, keychain, lines, log } = await setUp();
    security.items.set(`${KEYCHAIN_SERVICE}|gmail-refresh-token`, 'damaged');
    await signOut({ keychain, log, revoke: vi.fn() });
    expect(security.items.size).toBe(0);
    expect(lines[0]).toContain('unreadable');
  });
});
