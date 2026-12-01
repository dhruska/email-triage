import { describe, expect, it } from 'vitest';
import { parseUnsubscribe } from './header.js';

const POST = 'List-Unsubscribe=One-Click';

describe('parseUnsubscribe', () => {
  it('finds the HTTPS link, the mailto address and one-click', () => {
    expect(
      parseUnsubscribe(
        '<https://news.example.com/u?t=made-up>, <mailto:leave@news.example.com?subject=Stop%20please>',
        POST,
      ),
    ).toEqual({
      link: 'https://news.example.com/u?t=made-up',
      mailto: { address: 'leave@news.example.com', subject: 'Stop please', body: '' },
      oneClick: true,
    });
  });

  it('offers one-click only with the List-Unsubscribe-Post header', () => {
    expect(parseUnsubscribe('<https://news.example.com/u>', null).oneClick).toBe(false);
    expect(parseUnsubscribe('<https://news.example.com/u>', 'something else').oneClick).toBe(false);
    expect(parseUnsubscribe('<mailto:leave@news.example.com>', POST).oneClick).toBe(false);
  });

  it('gives a plain subject when the mailto has none', () => {
    expect(parseUnsubscribe('<mailto:leave@news.example.com>', null).mailto).toEqual({
      address: 'leave@news.example.com',
      subject: 'Unsubscribe',
      body: '',
    });
  });

  it.each([
    '<http://news.example.com/u>',
    '<javascript:alert(1)>',
    '<https://user:pass@news.example.com/u>',
    '<ftp://news.example.com/u>',
    '<not a url>',
    'https://news.example.com/u-without-brackets',
    '<mailto:not-an-address>',
  ])('ignores %s', (header) => {
    expect(parseUnsubscribe(header, POST)).toEqual({ link: null, mailto: null, oneClick: false });
  });

  it('uses the first HTTPS link when there are several', () => {
    expect(
      parseUnsubscribe(
        '<http://a.example.com/u>, <https://b.example.com/u>, <https://c.example.com/u>',
        POST,
      ).link,
    ).toBe('https://b.example.com/u');
  });

  it('handles a missing header', () => {
    expect(parseUnsubscribe(null, null)).toEqual({ link: null, mailto: null, oneClick: false });
  });
});
