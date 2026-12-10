import { readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { alive, sameStart, startedAt } from '#lib/spawned-programs';
import { holdersWithin, type ListedProgram, type ProgramTable, type StopReport, stopHolding, systemPrograms } from '#lib/spawned-programs/matching-programs.fixture.ts';

export const OWNER_FILE = 'owner.json';
export const ROOT_PREFIX = 'spec-run-test-';

const LINGER_MS = 2000;
const GRACE_MS = 1000;
const SETTLE_MS = 1000;
const NOTHING_STOPPED: StopReport = { stopped: [], survivors: [] };

export type GuardParts = { readonly table?: ProgramTable; readonly lingerMs?: number; readonly graceMs?: number; readonly settleMs?: number };
export type SweepParts = GuardParts & { readonly alive?: (pid: number) => boolean; readonly startedAt?: (pid: number) => Promise<number | undefined> };

type OwnerMark = { readonly pid: number; readonly startedAt: number | undefined };

function rootParts(root: string): string[] {
  try {
    const real = realpathSync(root);
    return real === root ? [root] : [root, real];
  } catch {
    return [root];
  }
}

function stopsOf(parts: readonly string[], guard: GuardParts, table: ProgramTable): Promise<StopReport> {
  return stopHolding(parts, { table, graceMs: guard.graceMs ?? GRACE_MS, settleMs: guard.settleMs ?? SETTLE_MS });
}

function programLines(programs: readonly ListedProgram[]): string[] {
  return programs.map((program) => `  ${program.pid} ${program.command}`);
}

function leakText(root: string, report: StopReport): string {
  const lines = [`the tests of this file left processes with ${root} in their command line, and the guard stopped them:`, ...programLines(report.stopped)];
  if (report.survivors.length > 0) lines.push(`these outlived KILL, so ${root} and its ${OWNER_FILE} stay:`, ...programLines(report.survivors));
  return lines.join('\n');
}

export async function writeOwnerMark(root: string, pid: number): Promise<void> {
  writeFileSync(join(root, OWNER_FILE), JSON.stringify({ pid, startedAt: (await startedAt(pid)) ?? null }));
}

export async function guardRoot(root: string, guard: GuardParts = {}): Promise<void> {
  const table = guard.table ?? systemPrograms;
  const parts = rootParts(root);
  const lingering = await holdersWithin(parts, guard.lingerMs ?? LINGER_MS, table);
  const report = lingering.length === 0 ? NOTHING_STOPPED : await stopsOf(parts, guard, table);
  if (report.survivors.length === 0) rmSync(root, { recursive: true, force: true });
  if (report.stopped.length > 0) throw new Error(leakText(root, report));
}

function ownerMarkOf(root: string): OwnerMark | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(root, OWNER_FILE), 'utf8')) as { pid?: unknown; startedAt?: unknown };
    if (typeof parsed.pid !== 'number' || !Number.isInteger(parsed.pid) || parsed.pid <= 0) return undefined;
    if (parsed.startedAt !== null && typeof parsed.startedAt !== 'number') return undefined;
    return { pid: parsed.pid, startedAt: parsed.startedAt ?? undefined };
  } catch {
    return undefined;
  }
}

async function ownerDead(mark: OwnerMark, sweep: SweepParts): Promise<boolean> {
  if (!(sweep.alive ?? alive)(mark.pid)) return true;
  const now = await (sweep.startedAt ?? startedAt)(mark.pid);
  return mark.startedAt !== undefined && now !== undefined && !sameStart(now, mark.startedAt);
}

function siblingRoots(root: string): string[] {
  const parent = dirname(root);
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(ROOT_PREFIX) && entry.name !== basename(root))
      .map((entry) => join(parent, entry.name));
  } catch {
    return [];
  }
}

export async function sweepSiblings(root: string, sweep: SweepParts = {}): Promise<void> {
  const table = sweep.table ?? systemPrograms;
  for (const sibling of siblingRoots(root)) {
    const mark = ownerMarkOf(sibling);
    if (mark === undefined || !(await ownerDead(mark, sweep))) continue;
    const report = await stopsOf(rootParts(sibling), sweep, table);
    if (report.survivors.length === 0) rmSync(sibling, { recursive: true, force: true });
  }
}
