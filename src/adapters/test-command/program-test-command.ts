import type { ChildProcess } from 'node:child_process';
import { childEnvironment, type Environment } from '#lib/child-environment';
import type { Clock } from '#lib/clock';
import { programGroups, type SpawnedPrograms } from '#lib/spawned-programs';
import type { TestCommand } from '#processes/coding/io';
import type { TestVerdict } from '#processes/coding/values';
import { VAULT_KEY_NAME } from '#processes/spec-flow/values';

const TEST_COMMAND_DEADLINE_MS = 30 * 60_000;
const STOP_GRACE_MS = 5_000;
const LONGEST_KEPT_LINE = 4_096;
const MINUTE_MS = 60_000;
const STOPPED_BY_RUN = 'the run stopped the test command';

export type TestProgram = {
  readonly command: string;
  readonly args: readonly string[];
  readonly environment: Readonly<Environment>;
  readonly allowed: readonly string[];
  readonly lastLines: number;
};

export type TestCommandLimits = {
  readonly clock: Clock;
  readonly deadlineMs?: number;
  readonly graceMs?: number;
  readonly programs?: SpawnedPrograms<ChildProcess>;
};

type ProgramExit = { readonly code: number | null; readonly ended: NodeJS.Signals | null };

class OutputTail {
  readonly #count: number;
  readonly #lines: string[] = [];
  #open = '';

  constructor(count: number) {
    this.#count = count;
  }

  add(text: string): void {
    const parts = (this.#open + text).split('\n');
    this.#open = (parts.pop() ?? '').slice(-LONGEST_KEPT_LINE);
    for (const part of parts) this.#keep(part);
  }

  lines(): readonly string[] {
    const open = this.#open.trimEnd();
    const kept = open === '' ? this.#lines : [...this.#lines, open];
    return kept.slice(-this.#count);
  }

  #keep(line: string): void {
    const trimmed = line.trimEnd();
    if (trimmed === '') return;
    this.#lines.push(trimmed.slice(-LONGEST_KEPT_LINE));
    if (this.#lines.length > this.#count) this.#lines.shift();
  }
}

function exitText({ code, ended }: ProgramExit): string {
  return code === null ? `the test command ended on ${ended ?? 'a signal'}` : `the test command exited with ${code}`;
}

function spanText(ms: number): string {
  return ms % MINUTE_MS === 0 ? `${ms / MINUTE_MS} min` : `${ms} ms`;
}

function deadlineText(ms: number): string {
  return `the test command ran past its time limit of ${spanText(ms)} and was stopped`;
}

function signalGroup(pid: number, signal: 'SIGTERM' | 'SIGKILL'): void {
  if (pid <= 0) return;
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

function abortedText(signal: AbortSignal, withdrawn: AbortSignal): Promise<string | undefined> {
  if (signal.aborted) return Promise.resolve(STOPPED_BY_RUN);
  return new Promise((resolve) => {
    const aborted = () => {
      withdrawn.removeEventListener('abort', gone);
      resolve(STOPPED_BY_RUN);
    };
    const gone = () => {
      signal.removeEventListener('abort', aborted);
      resolve(undefined);
    };
    signal.addEventListener('abort', aborted, { once: true });
    withdrawn.addEventListener('abort', gone, { once: true });
  });
}

export class ProgramTestCommand implements TestCommand {
  readonly #program: TestProgram;
  readonly #clock: Clock;
  readonly #deadlineMs: number;
  readonly #graceMs: number;
  readonly #programs: SpawnedPrograms<ChildProcess>;

  constructor(program: TestProgram, limits: TestCommandLimits) {
    this.#program = program;
    this.#clock = limits.clock;
    this.#deadlineMs = limits.deadlineMs ?? TEST_COMMAND_DEADLINE_MS;
    this.#graceMs = limits.graceMs ?? STOP_GRACE_MS;
    this.#programs = limits.programs ?? programGroups();
  }

  async verdict(folder: string, signal: AbortSignal): Promise<TestVerdict> {
    const { command, args, environment, allowed, lastLines } = this.#program;
    const { pid, child } = this.#programs.start({ command, args, cwd: folder, env: childEnvironment(environment, allowed, [VAULT_KEY_NAME]) as NodeJS.ProcessEnv });
    const tail = new OutputTail(lastLines);
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding('utf8');
      stream?.on('data', (text: string) => tail.add(text));
    }
    child.stdin?.end();
    const exit = new Promise<ProgramExit>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, ended) => resolve({ code, ended }));
    });
    const cut = await this.#cutText(exit, signal);
    if (cut !== undefined) await this.#stop(pid, exit);
    const ended = await exit;
    if (cut === undefined && ended.code === 0) return { kind: 'passed' };
    return { kind: 'failed', lastLines: [...tail.lines(), cut ?? exitText(ended)] };
  }

  async #cutText(exit: Promise<ProgramExit>, signal: AbortSignal): Promise<string | undefined> {
    const waits = new AbortController();
    try {
      return await Promise.race([
        exit.then(() => undefined),
        this.#clock.after(this.#deadlineMs, waits.signal).then(
          () => deadlineText(this.#deadlineMs),
          () => undefined,
        ),
        abortedText(signal, waits.signal),
      ]);
    } finally {
      waits.abort();
    }
  }

  async #stop(pid: number, exit: Promise<ProgramExit>): Promise<void> {
    signalGroup(pid, 'SIGTERM');
    const waits = new AbortController();
    try {
      const graceOver = await Promise.race([
        exit.then(
          () => false,
          () => false,
        ),
        this.#clock.after(this.#graceMs, waits.signal).then(
          () => true,
          () => false,
        ),
      ]);
      if (graceOver) signalGroup(pid, 'SIGKILL');
    } finally {
      waits.abort();
    }
  }
}
