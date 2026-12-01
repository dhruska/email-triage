import { describe, expect, it, vi } from 'vitest';
import type { Clock } from './rate-limiter.js';
import { withRetry } from './retry.js';

function googleError(status: number | undefined, extra: object = {}) {
  return Object.assign(new Error('from Google'), {
    response: status === undefined ? undefined : { status, data: {}, ...extra },
  });
}

function clock() {
  const sleeps: number[] = [];
  const value: Clock = { now: () => 0, sleep: async (ms) => void sleeps.push(ms) };
  return { value, sleeps };
}

describe('withRetry', () => {
  it('backs off exponentially on rate limits, then succeeds', async () => {
    const { value, sleeps } = clock();
    const call = vi
      .fn()
      .mockRejectedValueOnce(googleError(429))
      .mockRejectedValueOnce(
        googleError(403, { data: { error: { errors: [{ reason: 'userRateLimitExceeded' }] } } }),
      )
      .mockRejectedValueOnce(googleError(503))
      .mockResolvedValue('done');

    expect(await withRetry(call, { clock: value, random: () => 0 })).toBe('done');
    expect(sleeps).toEqual([1000, 2000, 4000]);
  });

  it('waits as long as Retry-After says', async () => {
    const { value, sleeps } = clock();
    const call = vi
      .fn()
      .mockRejectedValueOnce(googleError(429, { headers: new Headers({ 'retry-after': '7' }) }))
      .mockResolvedValue('done');
    await withRetry(call, { clock: value });
    expect(sleeps).toEqual([7000]);
  });

  it('retries when Google can’t be reached', async () => {
    const { value } = clock();
    const call = vi.fn().mockRejectedValueOnce(googleError(undefined)).mockResolvedValue('done');
    expect(await withRetry(call, { clock: value })).toBe('done');
  });

  it('doesn’t retry errors that won’t go away, such as a missing message or no permission', async () => {
    const { value, sleeps } = clock();
    for (const status of [400, 401, 404]) {
      const call = vi.fn().mockRejectedValue(googleError(status));
      await expect(withRetry(call, { clock: value })).rejects.toThrow();
      expect(call).toHaveBeenCalledTimes(1);
    }
    const noPermission = vi
      .fn()
      .mockRejectedValue(
        googleError(403, { data: { error: { errors: [{ reason: 'insufficientPermissions' }] } } }),
      );
    await expect(withRetry(noPermission, { clock: value })).rejects.toThrow();
    expect(noPermission).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it('gives up after the last attempt', async () => {
    const { value, sleeps } = clock();
    const call = vi.fn().mockRejectedValue(googleError(429));
    await expect(withRetry(call, { clock: value, attempts: 4, random: () => 0 })).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([1000, 2000, 4000]);
  });
});
