import { describe, expect, it } from 'vitest';
import { stepLabel } from './ask';

describe('stepLabel', () => {
  it('says what each step did, in plain words', () => {
    expect(stepLabel({ kind: 'search', query: 'roof quote', found: 2 })).toBe(
      'Searched for “roof quote”: 2 found',
    );
    expect(stepLabel({ kind: 'search', query: 'roofer', found: 0 })).toBe(
      'Searched for “roofer”: nothing found',
    );
    expect(stepLabel({ kind: 'read', count: 1 })).toBe('Read 1 email');
    expect(stepLabel({ kind: 'read', count: 3 })).toBe('Read 3 emails');
    expect(stepLabel({ kind: 'lookup', found: 1 })).toBe('Looked through sorted mail: 1 match');
    expect(stepLabel({ kind: 'lookup', found: 23 })).toBe('Looked through sorted mail: 23 matches');
  });
});
