import { describe, expect, it } from 'vitest';
import { keepSecret, redact } from './cli.js';

describe('redact', () => {
  it('removes every kept secret from text', () => {
    keepSecret('super-secret-value');
    expect(redact('value=super-secret-value; again super-secret-value')).toBe(
      'value=[redacted]; again [redacted]',
    );
  });

  it('ignores values too short to be real secrets', () => {
    keepSecret('token');
    expect(redact('a token')).toBe('a token');
  });
});
