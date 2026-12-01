import { describe, expect, it } from 'vitest';
import { createRateLimiter, type Clock } from './rate-limiter.js';

/** A clock that only moves when something sleeps. */
function fakeClock() {
  let time = 0;
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
  };
  return { clock, sleeps, advance: (ms: number) => void (time += ms), time: () => time };
}

describe('createRateLimiter', () => {
  it('lets a short burst through at once, then holds calls to the rate', async () => {
    const { clock, sleeps, time } = fakeClock();
    const limiter = createRateLimiter(6000, clock);

    // The bucket holds a sixth of a minute's units: 1,000 of 6,000.
    for (let i = 0; i < 50; i++) await limiter.take(20);
    expect(sleeps).toEqual([]);

    await limiter.take(20);
    expect(sleeps).toEqual([200]); // 20 units at 100 a second
    expect(time()).toBe(200);
  });

  it('never spends more than the rate plus one burst in any minute', async () => {
    const { clock, time } = fakeClock();
    const limiter = createRateLimiter(5000, clock);
    let spent = 0;
    while (time() < 60_000) {
      await limiter.take(20);
      if (time() < 60_000) spent += 20;
    }
    expect(spent).toBeLessThanOrEqual(5000 + 5000 / 6);
    expect(spent).toBeGreaterThan(5000);
  });

  it('refills while idle, up to one burst', async () => {
    const { clock, sleeps, advance } = fakeClock();
    const limiter = createRateLimiter(6000, clock);
    await limiter.take(1000);
    advance(60_000);
    await limiter.take(1000);
    expect(sleeps).toEqual([]);
    await limiter.take(100);
    expect(sleeps).toEqual([1000]);
  });

  it('can allow a bigger burst, such as a minute’s worth for the app’s live reads', async () => {
    const { clock, sleeps } = fakeClock();
    const limiter = createRateLimiter(900, clock, 900);
    for (let i = 0; i < 8; i++) await limiter.take(110);
    expect(sleeps).toEqual([]);
  });

  it('serves callers in the order they asked', async () => {
    const { clock } = fakeClock();
    const limiter = createRateLimiter(600, clock);
    const order: number[] = [];
    await Promise.all([1, 2, 3, 4].map((n) => limiter.take(60).then(() => order.push(n))));
    expect(order).toEqual([1, 2, 3, 4]);
  });
});
