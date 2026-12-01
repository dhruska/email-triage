import { isRetryable, retryAfterSeconds } from './google-errors.js';
import { realClock, type Clock } from './rate-limiter.js';

export interface RetryOptions {
  clock?: Clock;
  /** Attempts in all, including the first. */
  attempts?: number;
  random?: () => number;
}

const MAX_DELAY_MS = 64_000;

/**
 * Runs a Gmail call, retrying rate limits and Google's server errors with exponential backoff:
 * about 1, 2, 4, 8 and 16 seconds plus up to a second of jitter, or as long as Retry-After says.
 */
export async function withRetry<T>(call: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const clock = options.clock ?? realClock;
  const attempts = options.attempts ?? 6;
  const random = options.random ?? Math.random;
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= attempts || !isRetryable(error)) throw error;
      const retryAfter = retryAfterSeconds(error);
      const backoff = 1000 * 2 ** (attempt - 1) + Math.floor(random() * 1000);
      await clock.sleep(Math.min(MAX_DELAY_MS, retryAfter ? retryAfter * 1000 : backoff));
    }
  }
}
