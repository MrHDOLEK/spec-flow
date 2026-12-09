import { describe, expect, it, onTestFinished } from 'vitest';
import type { ProgramStart, SpawnedPrograms, StartedProgram } from './index.ts';

const GRACE_MS = 400;
const TERM_MARGIN_MS = 150;
const REFUSAL = 'starts are closed';

export type ProgramsUnderTest<Child> = {
  readonly programs: SpawnedPrograms<Child>;
  readonly endsOnTerm: ProgramStart;
  readonly outlivesTerm: ProgramStart;
  readonly ready: (program: StartedProgram<Child>) => Promise<void>;
  readonly pass: (ms: number) => Promise<void>;
};

function watched<Value>(promise: Promise<Value>): { readonly settled: () => boolean; readonly value: () => Value | undefined } {
  let settled = false;
  let value: Value | undefined;
  void promise.then((result) => {
    settled = true;
    value = result;
  });
  return { settled: () => settled, value: () => value };
}

function listedPids<Child>(programs: SpawnedPrograms<Child>): number[] {
  return programs.started().map((program) => program.pid);
}

export function spawnedProgramsContract<Child>(name: string, setUp: () => ProgramsUnderTest<Child>): void {
  const arranged = () => {
    const under = setUp();
    onTestFinished(async () => {
      await under.programs.endAll(0);
    });
    return under;
  };

  const startedAndReady = async (under: ProgramsUnderTest<Child>, program: ProgramStart) => {
    const started = under.programs.start(program);
    await under.ready(started);
    return started;
  };

  describe(`spawned-programs contract: ${name}`, () => {
    it('lists a started program while it runs', async () => {
      const under = arranged();

      const program = await startedAndReady(under, under.endsOnTerm);

      expect(listedPids(under.programs)).toEqual([program.pid]);
    });

    it('an abort of the start signal ends the program and takes it off the list', async () => {
      const under = arranged();
      const controller = new AbortController();
      await startedAndReady(under, { ...under.endsOnTerm, signal: controller.signal });

      controller.abort();
      await under.pass(TERM_MARGIN_MS);

      expect(listedPids(under.programs)).toEqual([]);
    });

    it('endAll ends a program that stops on TERM before the grace passes, and gives its pid', async () => {
      const under = arranged();
      const program = await startedAndReady(under, under.endsOnTerm);

      const ending = watched(under.programs.endAll(GRACE_MS));
      await under.pass(TERM_MARGIN_MS);

      expect(ending.value()).toEqual([program.pid]);
      expect(listedPids(under.programs)).toEqual([]);
    });

    it('endAll waits out the grace for a program that outlives TERM', async () => {
      const under = arranged();
      const program = await startedAndReady(under, under.outlivesTerm);

      const ending = watched(under.programs.endAll(GRACE_MS));
      await under.pass(GRACE_MS / 2);

      expect(ending.settled()).toBe(false);
      expect(listedPids(under.programs)).toEqual([program.pid]);
    });

    it('endAll kills a program that outlives TERM once the grace passes', async () => {
      const under = arranged();
      const program = await startedAndReady(under, under.outlivesTerm);

      const ending = watched(under.programs.endAll(GRACE_MS));
      await under.pass(GRACE_MS + TERM_MARGIN_MS);

      expect(ending.value()).toEqual([program.pid]);
      expect(listedPids(under.programs)).toEqual([]);
    });

    it('a start after refuseStarts throws its reason and lists nothing', () => {
      const under = arranged();
      under.programs.refuseStarts(REFUSAL);

      const start = () => under.programs.start(under.endsOnTerm);

      expect(start).toThrow(REFUSAL);
      expect(listedPids(under.programs)).toEqual([]);
    });
  });
}
