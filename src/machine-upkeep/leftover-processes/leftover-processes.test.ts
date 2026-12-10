import { describe, expect, it } from 'vitest';
import type { LiveExecutions } from '#engine/io';
import { leftoverChildren, stopLeftovers } from './leftover-processes.ts';
import type { ChildOwner, RecordedChild, RecordedChildren } from './recorded-children.port.ts';

const DEAD_OWNER: ChildOwner = { pid: 101, started: '1000' };
const LIVE_OWNER: ChildOwner = { pid: 102, started: '2000' };

function child(pid: number, owner: ChildOwner, key?: string): RecordedChild {
  return { record: `${owner.pid}-${pid}`, pid, command: `agent ${pid}`, owner, ...(key === undefined ? {} : { key }) };
}

class StandInChildren implements RecordedChildren {
  readonly stops: number[] = [];
  readonly #children: readonly RecordedChild[];
  readonly #unstoppable: ReadonlySet<number>;

  constructor(children: readonly RecordedChild[], unstoppable: readonly number[] = []) {
    this.#children = children;
    this.#unstoppable = new Set(unstoppable);
  }

  async list(): Promise<readonly RecordedChild[]> {
    return this.#children;
  }

  async ownerAlive(owner: ChildOwner): Promise<boolean> {
    return owner.pid === LIVE_OWNER.pid;
  }

  async stop(found: RecordedChild): Promise<boolean> {
    this.stops.push(found.pid);
    return !this.#unstoppable.has(found.pid);
  }
}

class StandInLive implements LiveExecutions {
  reads = 0;
  readonly #keys: readonly string[];

  constructor(keys: readonly string[] = []) {
    this.#keys = keys;
  }

  async keys(): Promise<readonly string[]> {
    this.reads += 1;
    return this.#keys;
  }
}

describe('leftover processes', () => {
  it('leftover processes: a child with a dead owner and no live key is a leftover', async () => {
    const left = child(7, DEAD_OWNER, 'ZZ-1');

    const found = await leftoverChildren(new StandInChildren([left]), new StandInLive(['ZZ-2']));

    expect(found).toEqual([left]);
  });

  it('leftover processes: a child whose owner lives is kept', async () => {
    const found = await leftoverChildren(new StandInChildren([child(7, LIVE_OWNER, 'ZZ-1')]), new StandInLive());

    expect(found).toEqual([]);
  });

  it('leftover processes: a child whose key a live execution holds is kept', async () => {
    const found = await leftoverChildren(new StandInChildren([child(7, DEAD_OWNER, 'ZZ-1')]), new StandInLive(['ZZ-1']));

    expect(found).toEqual([]);
  });

  it('leftover processes: a child with no key is matched by its owner only', async () => {
    const keyless = child(8, DEAD_OWNER);

    const found = await leftoverChildren(new StandInChildren([keyless, child(9, LIVE_OWNER)]), new StandInLive(['ZZ-1']));

    expect(found).toEqual([keyless]);
  });

  it('leftover processes: stopLeftovers stops each leftover it gets', async () => {
    const first = child(7, DEAD_OWNER, 'ZZ-1');
    const stuck = child(8, DEAD_OWNER);
    const children = new StandInChildren([first, stuck], [8]);

    const stops = await stopLeftovers(children, [first, stuck]);

    expect({ calls: children.stops, stops }).toEqual({ calls: [7, 8], stops: { stopped: [first], left: [stuck] } });
  });

  it('leftover processes: the live keys are read only when an owner is dead', async () => {
    const live = new StandInLive(['ZZ-1']);

    await leftoverChildren(new StandInChildren([child(7, LIVE_OWNER, 'ZZ-1'), child(8, LIVE_OWNER)]), live);

    expect(live.reads).toBe(0);
  });
});
