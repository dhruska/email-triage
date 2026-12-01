import { describe, expect, it } from 'vitest';
import { checkOneClickSignature, type SignedHeaders } from './dkim.js';

const GMAIL_PASS =
  'mx.google.com;\r\n       dkim=pass header.i=@news.example.com header.s=s1 header.b=madeup;\r\n       spf=pass smtp.mailfrom=bounce@news.example.com';
const SIGNATURE =
  'v=1; a=rsa-sha256; c=relaxed/relaxed; d=news.example.com; s=s1;\r\n h=From:To:Subject:Date:List-Unsubscribe:List-Unsubscribe-Post; bh=madeup; b=madeup';

const check = (overrides: Partial<SignedHeaders>) =>
  checkOneClickSignature({
    fromAddress: 'hello@news.example.com',
    authenticationResults: [GMAIL_PASS],
    dkimSignatures: [SIGNATURE],
    ...overrides,
  });

describe('checkOneClickSignature', () => {
  it('allows one-click when Gmail says the sender’s signature passed and covers both headers', () => {
    expect(check({})).toEqual({ ok: true, domain: 'news.example.com' });
  });

  it('accepts a signature from a parent domain of the sender', () => {
    expect(
      check({
        authenticationResults: ['mx.google.com; dkim=pass header.d=example.com'],
        dkimSignatures: [SIGNATURE.replace('d=news.example.com', 'd=example.com')],
      }),
    ).toEqual({ ok: true, domain: 'example.com' });
  });

  it('refuses when there’s no result from Gmail at the top', () => {
    expect(check({ authenticationResults: [] })).toEqual({ ok: false, reason: 'no-gmail-result' });
    // A result someone else added, even one claiming a pass, doesn't count.
    expect(
      check({ authenticationResults: ['relay.example.net; dkim=pass header.i=@news.example.com'] }),
    ).toEqual({ ok: false, reason: 'no-gmail-result' });
    expect(
      check({
        authenticationResults: [
          'relay.example.net; dkim=fail',
          'mx.google.com; dkim=pass header.i=@news.example.com',
        ],
      }),
    ).toEqual({ ok: false, reason: 'no-gmail-result' });
  });

  it.each(['fail', 'neutral', 'none', 'temperror'])('refuses when DKIM was %s', (result) => {
    expect(
      check({
        authenticationResults: [`mx.google.com; dkim=${result} header.i=@news.example.com`],
      }),
    ).toEqual({ ok: false, reason: 'not-signed' });
  });

  it('refuses a signature from a different domain than the sender', () => {
    expect(
      check({
        authenticationResults: ['mx.google.com; dkim=pass header.i=@bulkmailer.example.net'],
        dkimSignatures: [SIGNATURE.replace('d=news.example.com', 'd=bulkmailer.example.net')],
      }),
    ).toEqual({ ok: false, reason: 'other-domain' });
    // A look-alike that only ends with the same letters isn't a parent domain.
    expect(
      check({
        fromAddress: 'hello@fakenews.example',
        authenticationResults: ['mx.google.com; dkim=pass header.d=news.example'],
        dkimSignatures: [SIGNATURE.replace('d=news.example.com', 'd=news.example')],
      }),
    ).toEqual({ ok: false, reason: 'other-domain' });
  });

  it('refuses when the signature doesn’t cover the unsubscribe headers', () => {
    expect(check({ dkimSignatures: [SIGNATURE.replace(':List-Unsubscribe-Post', '')] })).toEqual({
      ok: false,
      reason: 'headers-not-signed',
    });
    expect(check({ dkimSignatures: [] })).toEqual({ ok: false, reason: 'headers-not-signed' });
  });
});
