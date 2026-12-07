import { getEventListeners } from 'node:events';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { Clock } from './index.ts';

const MANY_WAITS = 1000;
const SPREAD_MS = 13;
const TIMER_OVERFLOW = 'TimeoutOverflowWarning';

export type ClockUnderTest = { readonly clock: Clock; readonly pass: (ms: number) => Promise<void> };

function settledFlag(wait: Promise<void>): { readonly settled: () => boolean } {
  let settled = false;
  void wait.then(
    () => {
      settled = true;
    },
    () => undefined,
  );
  return { settled: () => settled };
}

export function clockContract(name: string, setUp: () => ClockUnderTest): void {
  describe(`clock contract: ${name}`, () => {
    it('a wait settles once its time has passed, and now moves on by that time', async () => {
      const { clock, pass } = setUp();
      const start = clock.now();

      const wait = settledFlag(clock.after(30));
      await pass(30);

      expect(wait.settled()).toBe(true);
      expect(clock.now() - start).toBeGreaterThanOrEqual(30);
    });

    it('a wait stays open before its time has passed', async () => {
      const { clock, pass } = setUp();

      const wait = settledFlag(clock.after(200));
      await pass(20);

      expect(wait.settled()).toBe(false);
    });

    it('waits settle in the order of their times, not of their calls', async () => {
      const { clock, pass } = setUp();
      const order: string[] = [];

      void clock.after(60).then(() => order.push('late'));
      void clock.after(20).then(() => order.push('early'));
      await pass(120);

      expect(order).toEqual(['early', 'late']);
    });

    it('waits with the same time settle in the order of their calls', async () => {
      const { clock, pass } = setUp();
      const order: string[] = [];

      void clock.after(20).then(() => order.push('first'));
      void clock.after(20).then(() => order.push('second'));
      await pass(40);

      expect(order).toEqual(['first', 'second']);
    });

    it('each of many waits started at spread times reads now at or after its time', async () => {
      const { clock, pass } = setUp();
      const seen: number[] = [];
      const timed = async (spread: number) => {
        await clock.after(spread);
        const start = clock.now();
        await clock.after(20);
        seen.push(clock.now() - start);
      };

      for (let wait = 0; wait < MANY_WAITS; wait += 1) void timed(wait % SPREAD_MS);
      await pass(SPREAD_MS + 100);

      expect(seen).toHaveLength(MANY_WAITS);
      expect(seen.filter((elapsed) => elapsed < 20)).toEqual([]);
    });

    it.each([2 ** 31, Number.POSITIVE_INFINITY])('a wait of %s ms, longer than the timer limit, stays open and warns nothing', async (ms) => {
      const { clock, pass } = setUp();
      const controller = new AbortController();
      const warnings: string[] = [];
      const listen = (warning: Error) => {
        if (warning.name === TIMER_OVERFLOW) warnings.push(warning.name);
      };
      process.on('warning', listen);
      onTestFinished(() => {
        process.off('warning', listen);
      });

      const wait = clock.after(ms, controller.signal);
      const settled = settledFlag(wait);
      await pass(20);
      controller.abort(new Error('done'));
      await wait.catch(() => undefined);

      expect(settled.settled()).toBe(false);
      expect(warnings).toEqual([]);
    });

    it('a continuation reads now at or after the time of its wait', async () => {
      const { clock, pass } = setUp();
      const start = clock.now();
      let seen = Number.NaN;

      void clock.after(20).then(() => {
        seen = clock.now();
      });
      await pass(40);

      expect(seen - start).toBeGreaterThanOrEqual(20);
    });

    it('a wait that a continuation starts inside the span settles in the span', async () => {
      const { clock, pass } = setUp();

      const chained = settledFlag(clock.after(20).then(() => clock.after(20)));
      await pass(80);

      expect(chained.settled()).toBe(true);
    });

    it.each([Number.NaN, -5])('a wait of %s ms settles at once', async (ms) => {
      const { clock, pass } = setUp();

      const wait = settledFlag(clock.after(ms));
      await pass(0);

      expect(wait.settled()).toBe(true);
    });

    it('an aborted wait rejects with the reason of its signal and never settles', async () => {
      const { clock, pass } = setUp();
      const controller = new AbortController();
      const reason = new Error('withdrawn');

      const wait = clock.after(30, controller.signal);
      const settled = settledFlag(wait);
      controller.abort(reason);
      await pass(60);

      await expect(wait).rejects.toBe(reason);
      expect(settled.settled()).toBe(false);
    });

    it('a wait leaves no abort listener behind once it settles or is aborted', async () => {
      const { clock, pass } = setUp();
      const settling = new AbortController();
      const aborting = new AbortController();

      const settled = clock.after(20, settling.signal);
      const aborted = clock.after(20, aborting.signal).catch(() => undefined);
      aborting.abort(new Error('withdrawn'));
      await pass(40);
      await Promise.all([settled, aborted]);

      expect(getEventListeners(settling.signal, 'abort')).toEqual([]);
      expect(getEventListeners(aborting.signal, 'abort')).toEqual([]);
    });

    it('a wait on a signal that is already aborted rejects at once', async () => {
      const { clock } = setUp();
      const controller = new AbortController();
      const reason = new Error('withdrawn');
      controller.abort(reason);

      const wait = clock.after(30, controller.signal);

      await expect(wait).rejects.toBe(reason);
    });
  });
}
