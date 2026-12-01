import { describe, expect, it } from 'vitest';
import { decodeSnippet, parseAddress } from './headers.js';

describe('parseAddress', () => {
  it('splits names and addresses in the usual forms', () => {
    expect(parseAddress('"Acme Jobs" <Jobs@Example.com>')).toEqual({
      name: 'Acme Jobs',
      address: 'jobs@example.com',
    });
    expect(parseAddress('Acme Billing <billing@example.com>')).toEqual({
      name: 'Acme Billing',
      address: 'billing@example.com',
    });
    expect(parseAddress('news@example.com')).toEqual({ name: '', address: 'news@example.com' });
    expect(parseAddress('"Smith, Pat \\"PJ\\"" <pat@example.org>')).toEqual({
      name: 'Smith, Pat "PJ"',
      address: 'pat@example.org',
    });
  });
});

describe('decodeSnippet', () => {
  it('turns Gmail’s escaped snippets back into text', () => {
    expect(decodeSnippet('Don&#39;t miss it &amp; save 20% &lt;today&gt; &#x2014; Acme')).toBe(
      "Don't miss it & save 20% <today> — Acme",
    );
  });
});
