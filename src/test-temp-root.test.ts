import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ListedProgram, ProgramTable, StopSignal } from '#lib/spawned-programs/matching-programs.fixture.ts';
import { guardRoot, OWNER_FILE, ROOT_PREFIX, type SweepParts, sweepSiblings } from './leaked-processes.fixture.ts';

type Ending = 'ends-on-term' | 'outlives-term' | 'outlives-kill';

class ProgramTableStandIn implements ProgramTable {
  readonly signals: string[] = [];
  readonly #programs = new Map<number, { readonly command: string; readonly ending: Ending }>();
  #failure: string | undefined;

  add(pid: number, command: string, ending: Ending = 'ends-on-term'): void {
    this.#programs.set(pid, { command, ending });
  }

  failWith(message: string): void {
    this.#failure = message;
  }

  async read(): Promise<readonly ListedProgram[]> {
    if (this.#failure !== undefined) throw new Error(this.#failure);
    return [...this.#programs].map(([pid, program]) => ({ pid, command: program.command }));
  }

  signal(pid: number, signal: StopSignal): void {
    this.signals.push(`${signal} ${pid}`);
    const program = this.#programs.get(pid);
    if (program === undefined) return;
    if (signal === 'SIGTERM' && program.ending === 'ends-on-term') this.#programs.delete(pid);
    if (signal === 'SIGKILL' && program.ending !== 'outlives-kill') this.#programs.delete(pid);
  }
}

const SHORT_WAITS = { lingerMs: 60, graceMs: 60, settleMs: 60 };
const LEAKED_PID = 7001;
const OTHER_PID = 7002;
const DEAD_OWNER = 4242;
const LIVE_OWNER = 4343;
const OWNER_START = 1_765_000_000;
const REUSED_PID_START = OWNER_START - 60;

function guardSetUp() {
  const table = new ProgramTableStandIn();
  const root = mkdtempSync(join(tmpdir(), 'guarded-'));
  return { table, root, parts: { ...SHORT_WAITS, table } };
}

function sweepSetUp(starts: ReadonlyMap<number, number | undefined> = new Map([[LIVE_OWNER, OWNER_START]])) {
  const table = new ProgramTableStandIn();
  const parent = mkdtempSync(join(tmpdir(), 'swept-'));
  const root = join(parent, `${ROOT_PREFIX}mine00`);
  mkdirSync(root);
  const parts: SweepParts = {
    ...SHORT_WAITS,
    table,
    alive: (pid) => starts.has(pid),
    startedAt: async (pid) => starts.get(pid),
  };
  return { table, parent, root, parts };
}

function siblingRoot(parent: string, name: string, owner?: string): string {
  const sibling = join(parent, `${ROOT_PREFIX}${name}`);
  mkdirSync(sibling);
  writeFileSync(join(sibling, 'kept.txt'), 'kept');
  if (owner !== undefined) writeFileSync(join(sibling, OWNER_FILE), owner);
  return sibling;
}

function ownerText(pid: number, startedAt: number | null): string {
  return JSON.stringify({ pid, startedAt });
}

describe('leaked processes of a test file', () => {
  it('test process guard: a process with this root in its command line fails the file and is named', async () => {
    const { table, root, parts } = guardSetUp();
    const command = `/bin/sleep 30 ${root}/held`;
    table.add(LEAKED_PID, command);

    const guarding = guardRoot(root, parts);

    await expect(guarding).rejects.toThrow(command);
  });

  it('test process guard: with no such process the file passes', async () => {
    const { table, root, parts } = guardSetUp();
    table.add(OTHER_PID, '/bin/sleep 30');

    await guardRoot(root, parts);

    expect(existsSync(root)).toBe(false);
  });

  it('test process guard: a process with another root passes', async () => {
    const { table, root, parts } = guardSetUp();
    const otherRoot = mkdtempSync(join(tmpdir(), 'guarded-'));
    table.add(OTHER_PID, `/bin/sleep 30 ${otherRoot}/held`);

    await guardRoot(root, parts);

    expect(table.signals).toEqual([]);
  });

  it('test process guard: a process that ignores TERM is killed and the file fails', async () => {
    const { table, root, parts } = guardSetUp();
    table.add(LEAKED_PID, `/bin/sh ${root}/loop.sh`, 'outlives-term');

    const guarding = guardRoot(root, parts);

    await expect(guarding).rejects.toThrow(`${root}/loop.sh`);
    expect(table.signals).toEqual([`SIGTERM ${LEAKED_PID}`, `SIGKILL ${LEAKED_PID}`]);
  });

  it('test process guard: a process alive after KILL keeps the root and owner.json', async () => {
    const { table, root, parts } = guardSetUp();
    writeFileSync(join(root, OWNER_FILE), ownerText(LIVE_OWNER, OWNER_START));
    table.add(LEAKED_PID, `/bin/sh ${root}/stuck.sh`, 'outlives-kill');

    await guardRoot(root, parts).catch(() => undefined);

    expect(existsSync(join(root, OWNER_FILE))).toBe(true);
  });

  it('test process guard: a failing ps fails the file with its error', async () => {
    const { table, root, parts } = guardSetUp();
    table.failWith('ps: operation not permitted');

    const guarding = guardRoot(root, parts);

    await expect(guarding).rejects.toThrow('ps: operation not permitted');
  });

  it('test process guard: the real path of the root matches too', async () => {
    const { table, root: realRoot, parts } = guardSetUp();
    const linkedRoot = `${realRoot}-link`;
    symlinkSync(realRoot, linkedRoot);
    const command = `/bin/sleep 30 ${realRoot}/held`;
    table.add(LEAKED_PID, command);

    const guarding = guardRoot(linkedRoot, parts);

    await expect(guarding).rejects.toThrow(command);
  });

  it('test root sweep: a root whose owner is dead loses its processes and its folder', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    const sibling = siblingRoot(parent, 'dead00', ownerText(DEAD_OWNER, OWNER_START));
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([`SIGTERM ${LEAKED_PID}`]);
    expect(existsSync(sibling)).toBe(false);
  });

  it('test root sweep: an owner pid that now runs a later start counts as dead and its root goes', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    const sibling = siblingRoot(parent, 'reus00', ownerText(LIVE_OWNER, REUSED_PID_START));
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([`SIGTERM ${LEAKED_PID}`]);
    expect(existsSync(sibling)).toBe(false);
  });

  it('test root sweep: a root whose owner lives stays whole', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    const sibling = siblingRoot(parent, 'live00', ownerText(LIVE_OWNER, OWNER_START));
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
    expect(existsSync(join(sibling, 'kept.txt'))).toBe(true);
  });

  it('test root sweep: an owner whose start reads a second later is the same start and its root stays', async () => {
    const { table, parent, root, parts } = sweepSetUp(new Map([[LIVE_OWNER, OWNER_START + 1]]));
    const sibling = siblingRoot(parent, 'tick00', ownerText(LIVE_OWNER, OWNER_START));
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
    expect(existsSync(join(sibling, 'kept.txt'))).toBe(true);
  });

  it('test root sweep: a root with no owner.json stays whole', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    const sibling = siblingRoot(parent, 'bare00');
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
    expect(existsSync(join(sibling, 'kept.txt'))).toBe(true);
  });

  it('test root sweep: a process whose root is gone is left', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    table.add(LEAKED_PID, `/bin/sleep 30 ${join(parent, `${ROOT_PREFIX}gone00`)}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
  });

  it('test root sweep: an owner whose start time cannot be read counts as alive', async () => {
    const { table, parent, root, parts } = sweepSetUp(new Map([[LIVE_OWNER, undefined]]));
    const sibling = siblingRoot(parent, 'lost00', ownerText(LIVE_OWNER, OWNER_START));
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
    expect(existsSync(join(sibling, 'kept.txt'))).toBe(true);
  });

  it('test root sweep: a malformed owner.json counts as alive', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    const sibling = siblingRoot(parent, 'torn00', '{"pid": 42');
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
    expect(existsSync(join(sibling, 'kept.txt'))).toBe(true);
  });

  it('test root sweep: a root it cannot read stays whole', async () => {
    const { table, parent, root, parts } = sweepSetUp();
    const sibling = siblingRoot(parent, 'shut00');
    mkdirSync(join(sibling, OWNER_FILE));
    table.add(LEAKED_PID, `/bin/sleep 30 ${sibling}/held`);

    await sweepSiblings(root, parts);

    expect(table.signals).toEqual([]);
    expect(existsSync(join(sibling, 'kept.txt'))).toBe(true);
  });
});
