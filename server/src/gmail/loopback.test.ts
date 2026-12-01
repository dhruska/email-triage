import { describe, expect, it } from 'vitest';
import { listenForRedirect } from './loopback.js';

describe('listenForRedirect', () => {
  it('listens on this Mac only and hands over the code when the state matches', async () => {
    const listener = await listenForRedirect('expected-state');
    expect(listener.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const response = await fetch(`${listener.redirectUri}/?state=expected-state&code=the-code`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('go back to the terminal');
    expect(await listener.code).toBe('the-code');
  });

  it('rejects a redirect whose state doesn’t match', async () => {
    const listener = await listenForRedirect('expected-state');
    const response = await fetch(`${listener.redirectUri}/?state=other&code=the-code`);
    expect(response.status).toBe(400);
    await expect(listener.code).rejects.toThrow(/didn’t match this sign-in/);
  });

  it('explains a sign-in cancelled or blocked in the browser', async () => {
    const listener = await listenForRedirect('expected-state');
    await fetch(`${listener.redirectUri}/?error=access_denied&state=expected-state`);
    await expect(listener.code).rejects.toThrow(/add this Gmail address as a test user/);
  });

  it('ignores other requests, such as the browser asking for an icon', async () => {
    const listener = await listenForRedirect('expected-state');
    expect((await fetch(`${listener.redirectUri}/favicon.ico`)).status).toBe(404);
    await fetch(`${listener.redirectUri}/?state=expected-state&code=still-works`);
    expect(await listener.code).toBe('still-works');
  });

  it('gives up after the timeout', async () => {
    const listener = await listenForRedirect('expected-state', 20);
    await expect(listener.code).rejects.toThrow(/timed out/);
  });
});
