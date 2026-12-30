import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api';
import { archiveAll } from './archiveEmails';

const ids = Array.from({ length: 2300 }, (_, n) => `m${n}`);

afterEach(() => vi.restoreAllMocks());

describe('archiveAll', () => {
  it('splits a large sender into requests the server accepts', async () => {
    const archive = vi.spyOn(api, 'archive').mockResolvedValue({ archived: 0 });
    expect(await archiveAll(ids)).toEqual({ archived: ids, error: null });
    expect(archive.mock.calls.map(([batch]) => batch.length)).toEqual([1000, 1000, 300]);
  });

  it('reports what was archived when it stops partway, so it can be undone', async () => {
    const error = new Error('Gmail didn’t answer.');
    vi.spyOn(api, 'archive').mockResolvedValueOnce({ archived: 1000 }).mockRejectedValue(error);
    expect(await archiveAll(ids)).toEqual({ archived: ids.slice(0, 1000), error });
  });
});
