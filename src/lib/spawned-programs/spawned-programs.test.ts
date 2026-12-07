import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { ManualClock } from '../clock/index.ts';
import { type GroupSignal, NodeSpawnedPrograms, type ProgramStart, programGroups } from './index.ts';
import { spawnedProgramsContract } from './spawned-programs.contract.ts';

const OUTLIVES_TERM = 'outlives-term';
const NO_PID = 'no-pid';
const READY = 'ready';
const SYSTEM_MARGIN_MS = 5;

class FakeChild extends EventEmitter {
  readonly pid: number | undefined;
  readonly outlivesTerm: boolean;

  constructor(pid: number | undefined, outlivesTerm: boolean) {
    super();
    this.pid = pid;
    this.outlivesTerm = outlivesTerm;
  }
}

class ProgramGroupsStandIn {
  readonly signals: string[] = [];
  readonly #alive = new Map<number, FakeChild>();
  #nextPid = 100;

  spawn = (program: ProgramStart): FakeChild => {
    if (program.command === NO_PID) return new FakeChild(undefined, false);
    const child = new FakeChild(this.#nextPid, program.command === OUTLIVES_TERM);
    this.#alive.set(this.#nextPid, child);
    this.#nextPid += 1;
    return child;
  };

  signalGroup = (pid: number, signal: GroupSignal): void => {
    this.signals.push(`${signal} ${pid}`);
    const child = this.#alive.get(pid);
    if (child === undefined || (signal === 'SIGTERM' && child.outlivesTerm)) return;
    this.exit(pid);
  };

  groupAlive = (pid: number): boolean => this.#alive.has(pid);

  exit(pid: number): void {
    const child = this.#alive.get(pid);
    this.#alive.delete(pid);
    child?.emit('exit');
  }
}

function standInPrograms() {
  const groups = new ProgramGroupsStandIn();
  const clock = new ManualClock(0);
  const programs = new NodeSpawnedPrograms({ spawn: groups.spawn, signalGroup: groups.signalGroup, groupAlive: groups.groupAlive, clock });
  return { groups, clock, programs };
}

function printed(child: ChildProcess, word: string): Promise<void> {
  return new Promise((resolve) => {
    let seen = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      seen += String(chunk);
      if (seen.includes(word)) resolve();
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

spawnedProgramsContract('NodeSpawnedPrograms on stand-in groups and ManualClock', () => {
  const { clock, programs } = standInPrograms();
  return {
    programs,
    endsOnTerm: { command: 'ends-on-term', args: [] },
    outlivesTerm: { command: OUTLIVES_TERM, args: [] },
    ready: async () => undefined,
    pass: (ms) => clock.advance(ms),
  };
});

spawnedProgramsContract('programGroups on this computer', () => ({
  programs: programGroups(),
  endsOnTerm: { command: 'sh', args: ['-c', `echo ${READY}; exec sleep 30`] },
  outlivesTerm: { command: 'sh', args: ['-c', `trap '' TERM; echo ${READY}; exec sleep 30`] },
  ready: (program) => printed(program.child, READY),
  pass: (ms) => sleep(ms + SYSTEM_MARGIN_MS),
}));

describe('spawned-programs isolation', () => {
  it('endAll sends TERM to every group, then KILL only to the groups alive when the grace ends', async () => {
    const { groups, clock, programs } = standInPrograms();
    programs.start({ command: 'ends-on-term', args: [] });
    programs.start({ command: OUTLIVES_TERM, args: [] });

    const ending = programs.endAll(400);
    await clock.advance(400);
    await ending;

    expect(groups.signals).toEqual(['SIGTERM 100', 'SIGTERM 101', 'SIGKILL 101']);
  });

  it('endAll looks at the groups every 50 ms and ends at the first look that finds none alive', async () => {
    const { groups, clock, programs } = standInPrograms();
    programs.start({ command: OUTLIVES_TERM, args: [] });
    void clock.after(120).then(() => groups.exit(100));

    const endedAt = programs.endAll(1_000).then(() => clock.now());
    await clock.advance(1_000);

    expect(await endedAt).toBe(150);
  });

  it('a child that spawn gives no pid is neither listed nor signalled on abort', () => {
    const { groups, programs } = standInPrograms();
    const controller = new AbortController();

    programs.start({ command: NO_PID, args: [], signal: controller.signal });
    controller.abort();

    expect(programs.started()).toEqual([]);
    expect(groups.signals).toEqual([]);
  });
});
