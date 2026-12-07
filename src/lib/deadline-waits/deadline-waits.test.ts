import { describe, expect, it } from 'vitest';
import { type Clock, ManualClock } from '../clock/index.ts';
import { DeadlineWaits, type WaitEnd } from './index.ts';

type Item = { readonly label: string };

function watched<Reply>(end: Promise<WaitEnd<Reply>>): { readonly seen: () => WaitEnd<Reply> | undefined } {
  let seen: WaitEnd<Reply> | undefined;
  void end.then((outcome) => {
    seen = outcome;
  });
  return { seen: () => seen };
}

describe('deadline-waits isolation', () => {
  it('a settled item ends with its reply and withdraws its deadline from the clock', async () => {
    const clock = new ManualClock(0);
    const waits = new DeadlineWaits<Item, string>(clock);
    const item = { label: 'pick one' };
    const end = waits.open(item, 1_000);
    waits.shown(item);

    const settled = waits.settle(item, 'yes');

    expect(settled).toBe(true);
    await expect(end).resolves.toEqual({ kind: 'settled', reply: 'yes' });
    expect(clock.openWaits()).toBe(0);
  });

  it('the deadline starts when the item is shown, not when it opens', async () => {
    const clock = new ManualClock(0);
    const waits = new DeadlineWaits<Item, string>(clock);
    const item = { label: 'pick one' };
    const end = watched(waits.open(item, 100));
    await clock.advance(500);
    waits.shown(item);

    await clock.advance(99);
    const beforeDeadline = end.seen();
    await clock.advance(1);

    expect(beforeDeadline).toBeUndefined();
    expect(end.seen()).toEqual({ kind: 'expired' });
  });

  it('an item that ended takes no reply', async () => {
    const clock = new ManualClock(0);
    const waits = new DeadlineWaits<Item, string>(clock);
    const item = { label: 'pick one' };
    const end = waits.open(item, 10);
    waits.shown(item);
    await clock.advance(10);

    const settled = waits.settle(item, 'late');

    expect(settled).toBe(false);
    await expect(end).resolves.toEqual({ kind: 'expired' });
  });

  it('a deadline that fired before the settle does not end the next wait of the same item', async () => {
    const deadlines: Array<() => void> = [];
    const clock: Clock = {
      now: () => 0,
      after: () =>
        new Promise<void>((fire) => {
          deadlines.push(fire);
        }),
    };
    const waits = new DeadlineWaits<Item, string>(clock);
    const item = { label: 'pick one' };
    void waits.open(item, 100);
    waits.shown(item);

    deadlines[0]?.();
    waits.settle(item, 'yes');
    const next = watched(waits.open(item, 1_000));
    await new Promise((turn) => setImmediate(turn));

    expect(next.seen()).toBeUndefined();
  });

  it('withdraw ends one item as withdrawn and leaves the others open', async () => {
    const clock = new ManualClock(0);
    const waits = new DeadlineWaits<Item, string>(clock);
    const first = { label: 'first' };
    const second = { label: 'second' };
    const firstEnd = waits.open(first, 1_000);
    const secondEnd = watched(waits.open(second, 1_000));

    waits.withdraw(first);

    await expect(firstEnd).resolves.toEqual({ kind: 'withdrawn' });
    expect(secondEnd.seen()).toBeUndefined();
  });

  it('withdrawAll ends every open item as withdrawn and returns them in the order they opened', async () => {
    const clock = new ManualClock(0);
    const waits = new DeadlineWaits<Item, string>(clock);
    const first = { label: 'first' };
    const second = { label: 'second' };
    const ends = [waits.open(first, 1_000), waits.open(second, 1_000)];

    const withdrawn = waits.withdrawAll();

    expect(withdrawn).toEqual([first, second]);
    await expect(Promise.all(ends)).resolves.toEqual([{ kind: 'withdrawn' }, { kind: 'withdrawn' }]);
  });

  it('refuses to open an item that is already open', () => {
    const waits = new DeadlineWaits<Item, string>(new ManualClock(0));
    const item = { label: 'pick one' };
    void waits.open(item, 1_000);

    expect(() => waits.open(item, 1_000)).toThrow('already open');
  });
});
