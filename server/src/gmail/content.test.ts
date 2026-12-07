import { describe, expect, it } from 'vitest';
import { readContent } from './content.js';

const withMessageId = (value: string | undefined) =>
  readContent({
    id: 'm1',
    internalDate: '0',
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: 'Acme <news@acme.example>' },
        ...(value === undefined ? [] : [{ name: 'Message-ID', value }]),
      ],
      body: { data: Buffer.from('Hello').toString('base64url') },
    },
  });

describe('readContent', () => {
  it('reads the Message-ID without its angle brackets, for mail apps to find the email', () => {
    expect(withMessageId('<abc.123@mail.acme.example>').messageId).toBe(
      'abc.123@mail.acme.example',
    );
    expect(withMessageId('  <abc@acme.example>  ').messageId).toBe('abc@acme.example');
  });

  it('has no Message-ID when the header is missing or isn’t one', () => {
    expect(withMessageId(undefined).messageId).toBeNull();
    expect(withMessageId('not an id').messageId).toBeNull();
    expect(withMessageId('<a@b.example> <c@d.example>').messageId).toBeNull();
  });
});
