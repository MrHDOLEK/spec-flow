import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const LISTED_LINE = /^\s*(\d+)\s(.*)$/;
const LIST_BUFFER_BYTES = 64 * 1024 * 1024;
const DEFAULT_GRACE_MS = 1000;
const LOOK_EVERY_MS = 50;
const KILL_SETTLE_MS = 1000;

export type ListedProgram = { readonly pid: number; readonly command: string };
export type StopSignal = 'SIGTERM' | 'SIGKILL';

export interface ProgramTable {
  read(): Promise<readonly ListedProgram[]>;
  signal(pid: number, signal: StopSignal): void;
}

export type StopOptions = { readonly graceMs?: number; readonly settleMs?: number; readonly table?: ProgramTable };
export type StopReport = { readonly stopped: readonly ListedProgram[]; readonly survivors: readonly ListedProgram[] };

function listedProgram(line: string): ListedProgram[] {
  const found = LISTED_LINE.exec(line);
  return found === null ? [] : [{ pid: Number(found[1]), command: found[2] ?? '' }];
}

export const systemPrograms: ProgramTable = {
  async read() {
    const { stdout } = await execFileAsync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: LIST_BUFFER_BYTES });
    return stdout.split('\n').flatMap(listedProgram);
  },
  signal(pid, signal) {
    try {
      process.kill(pid, signal);
    } catch {
      return;
    }
  },
};

export function programsHolding(programs: readonly ListedProgram[], parts: readonly string[]): ListedProgram[] {
  return programs.filter((program) => parts.some((part) => program.command.includes(part)));
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stillHolding(table: ProgramTable, programs: readonly ListedProgram[], parts: readonly string[]): Promise<ListedProgram[]> {
  const now = programsHolding(await table.read(), parts);
  return programs.filter((program) => now.some((listed) => listed.pid === program.pid));
}

async function holdersUntil(table: ProgramTable, programs: readonly ListedProgram[], parts: readonly string[], deadline: number): Promise<ListedProgram[]> {
  if (programs.length === 0) return [];
  let left = await stillHolding(table, programs, parts);
  while (left.length > 0 && Date.now() < deadline) {
    await pause(Math.min(LOOK_EVERY_MS, deadline - Date.now()));
    left = await stillHolding(table, left, parts);
  }
  return left;
}

export async function holdersWithin(parts: readonly string[], waitMs: number, table: ProgramTable = systemPrograms): Promise<ListedProgram[]> {
  const deadline = Date.now() + waitMs;
  return holdersUntil(table, programsHolding(await table.read(), parts), parts, deadline);
}

export async function stopHolding(parts: readonly string[], options: StopOptions = {}): Promise<StopReport> {
  const table = options.table ?? systemPrograms;
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const stopped = programsHolding(await table.read(), parts);
  for (const program of stopped) table.signal(program.pid, 'SIGTERM');
  const outlivedTerm = await holdersUntil(table, stopped, parts, Date.now() + graceMs);
  for (const program of outlivedTerm) table.signal(program.pid, 'SIGKILL');
  const survivors = await holdersUntil(table, outlivedTerm, parts, Date.now() + (options.settleMs ?? KILL_SETTLE_MS));
  return { stopped, survivors };
}
