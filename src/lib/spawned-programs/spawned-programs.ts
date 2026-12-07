import type { Clock } from '../clock/index.ts';

export type ProgramStart = {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
};

export type ExitingChild = {
  readonly pid?: number | undefined;
  once(event: 'exit', listener: () => void): unknown;
};

export type StartedProgram<Child> = { readonly pid: number; readonly args: string[]; readonly child: Child };

export interface SpawnedPrograms<Child> {
  start(program: ProgramStart): StartedProgram<Child>;
  started(): StartedProgram<Child>[];
  refuseStarts(reason: string): void;
  endAll(graceMs: number): Promise<number[]>;
}

export type GroupSignal = 'SIGTERM' | 'SIGKILL';

export type SpawnedProgramsParts<Child extends ExitingChild> = {
  readonly spawn: (program: ProgramStart) => Child;
  readonly signalGroup: (pid: number, signal: GroupSignal) => void;
  readonly groupAlive: (pid: number) => boolean;
  readonly clock: Clock;
};

const LOOK_EVERY_MS = 50;

export class NodeSpawnedPrograms<Child extends ExitingChild> implements SpawnedPrograms<Child> {
  readonly #parts: SpawnedProgramsParts<Child>;
  readonly #started = new Map<number, StartedProgram<Child>>();
  #refusal: string | undefined;

  constructor(parts: SpawnedProgramsParts<Child>) {
    this.#parts = parts;
  }

  start(program: ProgramStart): StartedProgram<Child> {
    if (this.#refusal !== undefined) throw new Error(this.#refusal);
    const child = this.#parts.spawn(program);
    const pid = child.pid ?? -1;
    const started = { pid, args: [...program.args], child };
    if (pid <= 0) return started;
    this.#started.set(pid, started);
    child.once('exit', () => this.#started.delete(pid));
    program.signal?.addEventListener('abort', () => this.#parts.signalGroup(pid, 'SIGTERM'), { once: true });
    return started;
  }

  started(): StartedProgram<Child>[] {
    return [...this.#started.values()];
  }

  refuseStarts(reason: string): void {
    this.#refusal = reason;
  }

  async endAll(graceMs: number): Promise<number[]> {
    const { signalGroup, groupAlive, clock } = this.#parts;
    const pids = [...this.#started.keys()];
    for (const pid of pids) signalGroup(pid, 'SIGTERM');
    const deadline = clock.now() + graceMs;
    while (pids.some(groupAlive) && clock.now() < deadline) await clock.after(LOOK_EVERY_MS);
    for (const pid of pids.filter(groupAlive)) signalGroup(pid, 'SIGKILL');
    return pids;
  }
}
