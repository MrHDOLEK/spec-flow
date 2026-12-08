import { describe, expect, it } from 'vitest';
import type { RecordLocks } from './spec-flow-ports.ts';

const NOTE = 'Tickets/ZZ-1/01-analyst.md';
const TURNS_INSIDE_WORK = 5;

type Lock = (work: () => Promise<void>) => Promise<void>;

async function otherTurns(): Promise<void> {
  for (let turn = 0; turn < TURNS_INSIDE_WORK; turn += 1) await Promise.resolve();
}

async function stepsOfTwoWorks(lock: Lock): Promise<string[]> {
  const steps: string[] = [];
  const work = async (): Promise<void> => {
    steps.push('starts');
    await otherTurns();
    steps.push('ends');
  };
  await Promise.all([lock(work), lock(work)]);
  return steps;
}

async function nextAfterThrow(lock: <T>(work: () => Promise<T>) => Promise<T>): Promise<{ failure: string; next: string }> {
  const failure = await lock(async () => {
    throw new Error('the work failed');
  }).catch((error: unknown) => String(error));
  const next = await lock(async () => 'taken');
  return { failure, next };
}

export function recordLocksContract(name: string, setUp: () => RecordLocks): void {
  describe(`record locks contract: ${name}`, () => {
    it('two works on one note do not overlap', async () => {
      const locks = setUp();

      const steps = await stepsOfTwoWorks((work) => locks.note(NOTE, work));

      expect(steps).toEqual(['starts', 'ends', 'starts', 'ends']);
    });

    it('a note lock taken again inside its own work runs at once', async () => {
      const locks = setUp();

      const inner = await locks.note(NOTE, () => locks.note(NOTE, async () => 'inner'));

      expect(inner).toBe('inner');
    });

    it('a note whose work throws passes the throw on and is free for the next work', async () => {
      const locks = setUp();

      const seen = await nextAfterThrow((work) => locks.note(NOTE, work));

      expect(seen).toEqual({ failure: 'Error: the work failed', next: 'taken' });
    });

    it('two works on the board do not overlap', async () => {
      const locks = setUp();

      const steps = await stepsOfTwoWorks((work) => locks.board(work));

      expect(steps).toEqual(['starts', 'ends', 'starts', 'ends']);
    });

    it('a board whose work throws passes the throw on and is free for the next work', async () => {
      const locks = setUp();

      const seen = await nextAfterThrow((work) => locks.board(work));

      expect(seen).toEqual({ failure: 'Error: the work failed', next: 'taken' });
    });
  });
}
