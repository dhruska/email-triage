import { afterEach, describe, expect, it } from 'vitest';
import { getFakeGmailUrl } from './env.js';

afterEach(() => {
  delete process.env.FAKE_GMAIL_URL;
});

describe('getFakeGmailUrl', () => {
  it('is off unless set', () => {
    expect(getFakeGmailUrl()).toBeUndefined();
  });

  it('accepts only an address on this machine', () => {
    process.env.FAKE_GMAIL_URL = 'http://127.0.0.1:4741';
    expect(getFakeGmailUrl()).toBe('http://127.0.0.1:4741/');
    process.env.FAKE_GMAIL_URL = 'https://gmail.example.com/';
    expect(() => getFakeGmailUrl()).toThrow(/must point at this machine/);
  });
});
