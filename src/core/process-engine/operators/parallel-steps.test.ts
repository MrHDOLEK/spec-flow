import { describe, expect, it } from 'vitest';
import { type BranchLead, ParallelSteps, type StepBranches } from './parallel-steps.ts';

type Held = { readonly item: string; readonly release: () => void; readonly fail: (error: Error) => void };

type Trail = { readonly started: string[]; readonly held: Held[]; readonly joined: (readonly string[])[]; inFlight: number; most: number };

function trailOf(): Trail {
  return { started: [], held: [], joined: [], inFlight: 0, most: 0 };
}

function branchesOf(trail: Trail, lead: BranchLead<string, string>): StepBranches<string, string, string> {
  return {
    lead: async () => lead,
    branch: (item) =>
      new Promise((resolve, reject) => {
        trail.started.push(item);
        trail.inFlight += 1;
        trail.most = Math.max(trail.most, trail.inFlight);
        trail.held.push({
          item,
          release: () => {
            trail.inFlight -= 1;
            resolve(`${item} built`);
          },
          fail: (error) => {
            trail.inFlight -= 1;
            reject(error);
          },
        });
      }),
    join: async (results) => {
      trail.joined.push([...results]);
      return `joined ${results.length}`;
    },
  };
}

async function settledTurns(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

function heldOf(trail: Trail, item: string): Held {
  const held = trail.held.find((candidate) => candidate.item === item);
  if (held === undefined) throw new Error(`no branch of ${item} is held`);
  return held;
}

async function released<End>(trail: Trail, ending: Promise<End>, order: readonly string[]): Promise<End> {
  let over = false;
  const end = ending.finally(() => {
    over = true;
  });
  for (let pass = 0; pass < order.length && !over; pass += 1) {
    for (const item of order) {
      await settledTurns();
      const index = trail.held.findIndex((held) => held.item === item);
      if (index >= 0) trail.held.splice(index, 1)[0]?.release();
    }
  }
  return end;
}

describe('parallel steps', () => {
  it('starts every branch before any ends, and joins once with the results in item order after the last ends', async () => {
    const trail = trailOf();

    const end = await released(trail, new ParallelSteps(branchesOf(trail, { kind: 'branches', items: ['a', 'b', 'c'], concurrency: 3 })).steps(), ['c', 'a', 'b']);

    expect({ end, started: trail.started, most: trail.most, joined: trail.joined }).toEqual({
      end: 'joined 3',
      started: ['a', 'b', 'c'],
      most: 3,
      joined: [['a built', 'b built', 'c built']],
    });
  });

  it('runs no more branches at once than its concurrency, and starts the next as one ends', async () => {
    const trail = trailOf();

    const end = await released(trail, new ParallelSteps(branchesOf(trail, { kind: 'branches', items: ['a', 'b', 'c'], concurrency: 2 })).steps(), ['b', 'c', 'a']);

    expect({ end, started: trail.started, most: trail.most, joined: trail.joined }).toEqual({
      end: 'joined 3',
      started: ['a', 'b', 'c'],
      most: 2,
      joined: [['a built', 'b built', 'c built']],
    });
  });

  it('a concurrency below one still runs the branches, one at a time', async () => {
    const trail = trailOf();

    const end = await released(trail, new ParallelSteps(branchesOf(trail, { kind: 'branches', items: ['a', 'b'], concurrency: 0 })).steps(), ['a', 'b']);

    expect({ end, most: trail.most, joined: trail.joined }).toEqual({ end: 'joined 2', most: 1, joined: [['a built', 'b built']] });
  });

  it('takes no new item after a branch fails, and rejects with its error', async () => {
    const trail = trailOf();
    const failure = new ParallelSteps(branchesOf(trail, { kind: 'branches', items: ['a', 'b', 'c', 'd'], concurrency: 2 })).steps().catch((error: unknown) => error);
    await settledTurns();

    heldOf(trail, 'a').fail(new Error('a broke'));
    await settledTurns();
    heldOf(trail, 'b').release();
    await settledTurns();

    expect({ failure: await failure, started: trail.started, joined: trail.joined }).toEqual({ failure: new Error('a broke'), started: ['a', 'b'], joined: [] });
  });

  it('an ended lead runs no branch and no join', async () => {
    const trail = trailOf();

    const end = await new ParallelSteps(branchesOf(trail, { kind: 'ended', end: 'held' })).steps();

    expect({ end, started: trail.started, joined: trail.joined }).toEqual({ end: 'held', started: [], joined: [] });
  });
});
