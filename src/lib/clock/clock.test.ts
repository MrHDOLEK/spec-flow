import { describe, expect, it } from 'vitest';
import { clockContract } from './clock.contract.ts';
import { ManualClock, SystemClock } from './index.ts';

const SYSTEM_MARGIN_MS = 5;
const PROMISE_STEPS = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

clockContract('ManualClock', () => {
  const clock = new ManualClock(1_000);
  return { clock, pass: (ms) => clock.advance(ms) };
});

clockContract('SystemClock', () => ({ clock: new SystemClock(), pass: (ms) => sleep(ms + SYSTEM_MARGIN_MS) }));

function activeTimers(): number {
  return process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length;
}

describe('clock isolation', () => {
  describe('manual clock', () => {
    it('an advance with no waits moves now by the whole span', async () => {
      const clock = new ManualClock(1_000);

      await clock.advance(50);

      expect(clock.now()).toBe(1_050);
    });

    it('refuses a second advance while one runs', async () => {
      const clock = new ManualClock(0);
      const running = clock.advance(100);

      const second = clock.advance(50);

      await expect(second).rejects.toThrow('ManualClock.advance is already running');
      await running;
    });

    it('advance works again once the earlier one ends', async () => {
      const clock = new ManualClock(0);
      await clock.advance(100);

      await clock.advance(50).catch(() => undefined);

      expect(clock.now()).toBe(150);
    });

    it.each([Number.NaN, -20, Number.POSITIVE_INFINITY])('refuses an advance of %s ms', async (ms) => {
      const clock = new ManualClock(10);

      await expect(clock.advance(ms)).rejects.toThrow(RangeError);
      expect(clock.now()).toBe(10);
    });

    it('a continuation reads now as exactly the time of its wait', async () => {
      const clock = new ManualClock(0);
      const seen: number[] = [];

      void clock.after(100).then(() => seen.push(clock.now()));
      void clock.after(50).then(() => seen.push(clock.now()));
      await clock.advance(200);

      expect(seen).toEqual([50, 100]);
    });

    it('a 50 ms poll with promise steps between its waits runs 10 times over an advance of 500 ms', async () => {
      const clock = new ManualClock(0);
      let polls = 0;
      const poll = async () => {
        for (;;) {
          await clock.after(50);
          for (let step = 0; step < PROMISE_STEPS; step += 1) await Promise.resolve();
          polls += 1;
        }
      };

      void poll();
      await clock.advance(500);

      expect(polls).toBe(10);
    });

    it('an aborted wait leaves the queue of open waits', async () => {
      const clock = new ManualClock(0);
      const controller = new AbortController();

      const wait = clock.after(20, controller.signal);
      controller.abort(new Error('withdrawn'));
      await wait.catch(() => undefined);

      expect(clock.openWaits()).toBe(0);
    });
  });

  describe('system clock', () => {
    it('an aborted wait leaves no timer behind', async () => {
      const clock = new SystemClock();
      const controller = new AbortController();
      const before = activeTimers();

      const wait = clock.after(10_000, controller.signal);
      controller.abort(new Error('withdrawn'));
      await wait.catch(() => undefined);

      expect(activeTimers()).toBe(before);
    });

    it('an endless wait without a signal holds no timer', () => {
      const clock = new SystemClock();
      const before = activeTimers();

      void clock.after(Number.POSITIVE_INFINITY);

      expect(activeTimers()).toBe(before);
    });
  });
});
