import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { holdersWithin, type ListedProgram, type ProgramTable, stopHolding, systemPrograms } from './matching-programs.fixture.ts';

const START_INSTANT = join(import.meta.dirname, 'start-instant.ts');
const GRACE_MS = 400;
const REAP_MS = 200;
const LOOK_EVERY_MS = 25;
const LOOKS = 200;
const CLOCK_SLACK_S = 5;
const SLOW_READ_MS = 200;
const DEADLINE_MS = 400;
const OVERSHOOT_MS = 600;
const HELD_PART = '/held-by-a-stand-in';
const EXEC_ON_TERM = "trap 'exec /bin/sleep 30' TERM; while :; do /bin/sleep 0.05; done";

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startedAtUnder(pid: number, settings: Readonly<Record<string, string>>): unknown {
  const script = `import { startedAt } from ${JSON.stringify(START_INSTANT)}; console.log(JSON.stringify((await startedAt(${pid})) ?? null));`;
  const printed = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, ...settings }, encoding: 'utf8' });
  return JSON.parse(printed.stdout);
}

async function listedWith(part: string): Promise<void> {
  for (let look = 0; look < LOOKS; look += 1) {
    if ((await systemPrograms.read()).some((program) => program.command.includes(part))) return;
    await pause(LOOK_EVERY_MS);
  }
}

class SlowProgramTable implements ProgramTable {
  readonly #programs: readonly ListedProgram[];

  constructor(programs: readonly ListedProgram[]) {
    this.#programs = programs;
  }

  async read(): Promise<readonly ListedProgram[]> {
    await pause(SLOW_READ_MS);
    return this.#programs;
  }

  signal(): void {}
}

function startedChild(args: readonly string[]): ChildProcess {
  const child = spawn('/bin/sh', [...args], { stdio: 'ignore' });
  onTestFinished(() => {
    child.kill('SIGKILL');
  });
  return child;
}

describe('spawned-programs: stop helper and start instant', () => {
  it('matching processes: a start read in another locale and time zone is the same instant', () => {
    const elsewhere = startedAtUnder(process.pid, { LC_ALL: 'pl_PL.UTF-8', TZ: 'Asia/Tokyo' });

    const fixed = startedAtUnder(process.pid, { LC_ALL: 'C', TZ: 'UTC' });

    expect(Math.abs(Number(fixed) - (Date.now() / 1000 - process.uptime()))).toBeLessThan(CLOCK_SLACK_S);
    expect(elsewhere).toBe(fixed);
  });

  it('matching processes: KILL reads the command line again and spares a reused PID', async () => {
    const marker = mkdtempSync(join(tmpdir(), 'matching-'));
    const child = startedChild(['-c', EXEC_ON_TERM, marker]);
    await listedWith(marker);

    const report = await stopHolding([marker], { graceMs: GRACE_MS });
    await pause(REAP_MS);

    expect(report.stopped.map((program) => program.pid)).toEqual([child.pid]);
    expect(child.signalCode).toBeNull();
    expect(child.exitCode).toBeNull();
  });

  it('matching processes: a wait with slow ps reads ends by its deadline', async () => {
    const table = new SlowProgramTable([{ pid: 7001, command: `/bin/sleep 30 ${HELD_PART}` }]);
    const began = Date.now();

    await holdersWithin([HELD_PART], DEADLINE_MS, table);

    expect(Date.now() - began).toBeLessThan(DEADLINE_MS + OVERSHOOT_MS);
  });
});
