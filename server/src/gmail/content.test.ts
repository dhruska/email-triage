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

const withBody = (bytes: Buffer, contentType: string) =>
  readContent({
    id: 'm1',
    internalDate: '0',
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'From', value: 'Acme <jobs@acme.example>' },
        { name: 'Content-Type', value: contentType },
      ],
      body: { data: bytes.toString('base64url') },
    },
  }).text;

describe('reading the email text', () => {
  it('reads UTF-8 text the sender mislabeled as Latin-1, so dashes don’t turn into â€“', () => {
    const bytes = Buffer.from('$190–230K base plus equity', 'utf8');
    expect(withBody(bytes, 'text/plain; charset=iso-8859-1')).toBe('$190–230K base plus equity');
    expect(withBody(bytes, 'text/plain; charset="windows-1252"')).toBe(
      '$190–230K base plus equity',
    );
  });

  it('still reads real Latin-1 text as Latin-1', () => {
    const bytes = Buffer.from('Café à Zürich', 'latin1');
    expect(withBody(bytes, 'text/plain; charset=iso-8859-1')).toBe('Café à Zürich');
  });

  it('reads the charset the email declares', () => {
    expect(withBody(Buffer.from('Grüße', 'utf8'), 'text/plain; charset=utf-8')).toBe('Grüße');
  });
});
