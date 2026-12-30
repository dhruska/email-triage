import { describe, expect, it } from 'vitest';
import { groupsBySender, rememberGroupsBySender, tickedIds } from './senders';

const bank = { ids: ['a', 'b', 'c'], keptIds: ['tax'] };

describe('tickedIds', () => {
  it('covers all of a sender’s emails except kept ones', () => {
    expect(tickedIds(bank, new Map())).toEqual(['a', 'b', 'c']);
  });

  it('leaves out emails unticked by hand, and adds a kept one ticked by hand', () => {
    const ticks = new Map([
      ['b', false],
      ['tax', true],
    ]);
    expect(tickedIds(bank, ticks)).toEqual(['a', 'c', 'tax']);
  });

  it('leaves an unticked email out even after it’s no longer kept', () => {
    expect(tickedIds({ ids: ['tax'], keptIds: [] }, new Map([['tax', false]]))).toEqual([]);
  });
});

describe('remembering the view', () => {
  it('is off until turned on, and can be turned off again', () => {
    expect(groupsBySender()).toBe(false);
    rememberGroupsBySender(true);
    expect(groupsBySender()).toBe(true);
    rememberGroupsBySender(false);
    expect(groupsBySender()).toBe(false);
  });
});
