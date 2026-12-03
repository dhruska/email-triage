/**
 * Gmail allows 6,000 quota units per user per minute. The worker keeps to about 5,000, leaving
 * room for the web app's live reads. Costs are Google's, from
 * https://developers.google.com/workspace/gmail/api/reference/quota
 */
export const QUOTA_COST = {
  getProfile: 1,
  historyList: 2,
  messagesList: 5,
  messagesGetMetadata: 20,
  messagesGetFull: 60,
  messagesModify: 5,
  threadsGetFull: 120,
  messagesBatchModify: 50,
} as const;

export const WORKER_UNITS_PER_MINUTE = 5000;

export interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * A token bucket: units refill steadily at unitsPerMinute. By default the bucket holds a sixth of
 * a minute's units, so no 60-second window can go far over the rate, however calls bunch up. The
 * app's live reads use a bigger burst, so opening a few emails in a row never waits.
 */
export function createRateLimiter(
  unitsPerMinute: number,
  clock: Clock = realClock,
  burst = unitsPerMinute / 6,
) {
  const capacity = burst;
  const perMs = unitsPerMinute / 60_000;
  let tokens = capacity;
  let last = clock.now();
  let queue = Promise.resolve();

  function refill() {
    const now = clock.now();
    tokens = Math.min(capacity, tokens + (now - last) * perMs);
    last = now;
  }

  return {
    /** Waits until `cost` units are available, then spends them. Callers are served in order. */
    take(cost: number): Promise<void> {
      const turn = queue.then(async () => {
        refill();
        if (tokens < cost) {
          await clock.sleep(Math.ceil((cost - tokens) / perMs));
          refill();
        }
        tokens -= cost;
      });
      queue = turn.catch(() => {});
      return turn;
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

/** Doesn't limit anything; for one-off commands that make a handful of calls. */
export const noLimit: RateLimiter = { take: async () => {} };
