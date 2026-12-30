import { api } from '@/api';

/** The most emails one archive or unarchive request takes. */
const REQUEST_LIMIT = 1000;

export const emails = (count: number) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? 'email' : 'emails'}`;

async function inBatches(ids: string[], send: (batch: string[]) => Promise<unknown>) {
  for (let start = 0; start < ids.length; start += REQUEST_LIMIT) {
    await send(ids.slice(start, start + REQUEST_LIMIT));
  }
}

/**
 * Archives any number of emails. If Gmail stops answering partway, returns what was archived with
 * the error, so that much can still be undone.
 */
export async function archiveAll(
  ids: string[],
): Promise<{ archived: string[]; error: Error | null }> {
  const archived: string[] = [];
  try {
    await inBatches(ids, async (batch) => {
      await api.archive(batch);
      archived.push(...batch);
    });
  } catch (error) {
    return { archived, error: error as Error };
  }
  return { archived, error: null };
}

/** Puts archived mail back in the inbox. */
export const unarchiveAll = (ids: string[]) => inBatches(ids, api.unarchive);
