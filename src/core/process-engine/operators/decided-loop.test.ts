import { describe, expect, it } from 'vitest';
import { DecidedLoop, type LoopBranches, ONWARD } from './decided-loop.ts';

const IDLE_LIMIT = 2;

type Trail = {
  readonly decisions: readonly string[];
  readonly progressing: readonly boolean[];
  readonly taken: string[];
  readonly heldAfter: number | undefined;
  readonly endsAt: number | undefined;
  progress: number;
};

function branches(trail: Trail): LoopBranches<string, string> {
  const decided = () => trail.decisions[trail.progress];
  return {
    decide: async () => {
      const branch = decided();
      return branch === undefined ? { kind: 'finished' } : { kind: 'branch', branch };
    },
    finish: async () => 'finished',
    mark: async (decision) => `${decision.kind === 'branch' ? decision.branch : 'finished'} ${trail.progress}`,
    take: async (branch) => {
      trail.taken.push(branch);
      if (trail.taken.length === trail.endsAt) return { kind: 'ended', end: `ended at ${branch}` };
      if (trail.progressing[trail.taken.length - 1] ?? true) trail.progress += 1;
      return ONWARD;
    },
    held: async () => (trail.taken.length === trail.heldAfter ? { kind: 'ended', end: 'held' } : ONWARD),
    stalled: async (branch) => `stalled at ${branch}`,
  };
}

function trailOf(decisions: readonly string[], parts: Partial<Omit<Trail, 'decisions' | 'taken' | 'progress'>> = {}): Trail {
  return { decisions, progressing: [], taken: [], heldAfter: undefined, endsAt: undefined, progress: 0, ...parts };
}

describe('decided loop', () => {
  it('takes each decided branch until the decision is finished, then finishes', async () => {
    const trail = trailOf(['draft', 'review', 'draft']);

    const end = await new DecidedLoop(branches(trail), IDLE_LIMIT).loop();

    expect({ end, taken: trail.taken }).toEqual({ end: 'finished', taken: ['draft', 'review', 'draft'] });
  });

  it('stalls at the branch that makes no progress as often as the idle limit in a row', async () => {
    const trail = trailOf(['draft', 'review'], { progressing: [false, true, false, false] });

    const end = await new DecidedLoop(branches(trail), IDLE_LIMIT).loop();

    expect({ end, taken: trail.taken }).toEqual({ end: 'stalled at review', taken: ['draft', 'draft', 'review', 'review'] });
  });

  it('a held end after a branch ends the loop', async () => {
    const trail = trailOf(['draft', 'review'], { heldAfter: 1 });

    const end = await new DecidedLoop(branches(trail), IDLE_LIMIT).loop();

    expect({ end, taken: trail.taken }).toEqual({ end: 'held', taken: ['draft'] });
  });

  it('the end of a branch ends the loop', async () => {
    const trail = trailOf(['draft', 'review'], { endsAt: 2 });

    const end = await new DecidedLoop(branches(trail), IDLE_LIMIT).loop();

    expect({ end, taken: trail.taken }).toEqual({ end: 'ended at review', taken: ['draft', 'review'] });
  });
});
