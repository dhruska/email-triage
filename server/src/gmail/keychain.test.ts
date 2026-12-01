import { describe, expect, it } from 'vitest';
import { UserError } from '../cli.js';
import { fakeSecurity, savedSignIn } from '../test/google.js';
import { createKeychain, KEYCHAIN_SERVICE } from './keychain.js';

describe('Keychain storage', () => {
  it('saves a sign-in and reads it back', async () => {
    const security = fakeSecurity();
    const keychain = createKeychain(security.run);
    await keychain.save(savedSignIn());
    expect(await keychain.load()).toEqual(savedSignIn());
    expect([...security.items.keys()]).toEqual([`${KEYCHAIN_SERVICE}|gmail-refresh-token`]);
  });

  it('never puts the token in a command’s arguments, or in its input unencoded', async () => {
    const security = fakeSecurity();
    await createKeychain(security.run).save(savedSignIn());
    const token = savedSignIn().refreshToken;
    for (const call of security.calls) {
      expect(call.args.join(' ')).not.toContain(token);
      expect(call.input ?? '').not.toContain(token);
    }
    expect(security.calls[0]).toMatchObject({ args: ['-i'] });
  });

  it('returns null when nothing is saved', async () => {
    expect(await createKeychain(fakeSecurity().run).load()).toBeNull();
  });

  it('explains a saved value it can’t read', async () => {
    const security = fakeSecurity();
    security.items.set(`${KEYCHAIN_SERVICE}|gmail-refresh-token`, 'not-a-sign-in');
    await expect(createKeychain(security.run).load()).rejects.toThrow(/Sign in again/);
  });

  it('fails when the saved value doesn’t read back the same', async () => {
    const security = fakeSecurity();
    const dropsWrites: typeof security.run = (args, input) =>
      args[0] === '-i'
        ? Promise.resolve({ code: 0, stdout: '', stderr: '' })
        : security.run(args, input);
    await expect(createKeychain(dropsWrites).save(savedSignIn())).rejects.toBeInstanceOf(UserError);
  });

  it('clears a saved sign-in, and says when there was none', async () => {
    const keychain = createKeychain(fakeSecurity().run);
    await keychain.save(savedSignIn());
    expect(await keychain.clear()).toBe(true);
    expect(await keychain.load()).toBeNull();
    expect(await keychain.clear()).toBe(false);
  });
});
