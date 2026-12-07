import { describe, expect, it } from 'vitest';
import { appleMailLink, isAppleDevice } from './appleMail';

describe('Apple Mail links', () => {
  it('links to the email by its Message-ID, encoded', () => {
    expect(appleMailLink('abc.123+x@mail.acme.example')).toBe(
      'message://%3Cabc.123%2Bx%40mail.acme.example%3E',
    );
  });

  it('is offered only on Apple devices', () => {
    expect(
      isAppleDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'),
    ).toBe(true);
    expect(
      isAppleDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'),
    ).toBe(true);
    expect(isAppleDevice('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0')).toBe(
      false,
    );
    expect(isAppleDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0')).toBe(false);
  });
});
