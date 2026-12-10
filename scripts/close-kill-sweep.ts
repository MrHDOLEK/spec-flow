import { type ChildProcess, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { scriptedClaude } from '#adapters/coding-agent/scripted-claude.fixture.ts';
import { installPath } from '#lib/install-root';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { SystemClock } from '#lib/clock';
import { SecretRedactor } from '#lib/secret-redaction';
import { runStoreOf } from '#processes/spec-flow/dsl';
import type { RunStore } from '#processes/spec-flow/storage';
import { CLOSE_ITEM, CLOSE_SEQUENCE, type RunSnapshot, runStatePlaces } from '#processes/spec-flow/values';
import { sweepRefusal } from '../src/run-continuity/sweep-refusal.ts';
import { xdgFolders } from '#lib/xdg-folders';

const CLOSE_ORDER: readonly string[] = Object.values(CLOSE_ITEM);
const OWNER_HOME = userInfo().homedir;
const STAND_IN_HOME = join(tmpdir(), 'sf1-standin-home');
const QA_SCRATCH = join(OWNER_HOME, 'Development', 'sf1-qa-scratch');
const CLI = installPath('src', 'cli.ts');
const POLL_MS = 1;
const KILL_DEADLINE_MS = 120_000;
const SHOWN_LOG_LINES = 5;
const OWNER_KEY_NAMES: readonly string[] = ['SPEC_VAULT_KEY', 'SPEC_VAULT', 'SPEC_VAULT_DIR', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME'];
const OWNER_KEY_PREFIX = 'OP_';

type SweepPlace = { specId: string; home: string; repo: string; folder: string; env: NodeJS.ProcessEnv };

type Launch = { child: ChildProcess; log: string; exit: Promise<number | null> };

type KillEnd = 'killed' | 'exited' | 'timed out';

function doneOf(row: RunSnapshot | undefined): readonly string[] {
  return row?.sequences?.[CLOSE_SEQUENCE]?.done ?? [];
}

function lastIndexOf(done: readonly string[]): number {
  return Math.max(-1, ...done.map((item) => CLOSE_ORDER.indexOf(item)));
}

function closeGap(done: readonly string[]): string | undefined {
  const unknown = done.filter((item) => !CLOSE_ORDER.includes(item));
  if (unknown.length > 0) return `gap: ${unknown.join(', ')} is no close item`;
  const last = lastIndexOf(done);
  const unmarked = CLOSE_ORDER.slice(0, Math.max(last, 0)).filter((item) => !done.includes(item));
  return unmarked.length > 0 ? `gap: ${unmarked.join(', ')} has no mark before ${CLOSE_ORDER[last]}` : undefined;
}

function lastFinished(done: readonly string[]): string {
  return CLOSE_ORDER[lastIndexOf(done)] ?? 'none';
}

function withoutOwnerKeys(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !OWNER_KEY_NAMES.includes(name) && !name.startsWith(OWNER_KEY_PREFIX)));
}

function sweepPlace(specId: string, home: string, repo: string): SweepPlace {
  const env = { ...withoutOwnerKeys(process.env), HOME: home, SPEC_LOCK_DIR: process.env.SPEC_LOCK_DIR ?? join(xdgFolders(process.env, OWNER_HOME).cache, 'spec-flow') };
  const refusal = sweepRefusal({ home, repo, env }, { home: OWNER_HOME, env: process.env });
  if (refusal !== undefined) throw new Error(`close-kill-sweep: refused: ${refusal}`);
  mkdirSync(runStatePlaces(xdgFolders({}, home).state).folder, { recursive: true });
  const folder = mkdtempSync(join(tmpdir(), 'close-kill-sweep-'));
  return { specId, home, repo, folder, env: { ...env, SPEC_RUN_CLAUDE_PATH: scriptedClaude(join(folder, 'bin')) } };
}

function launched(place: SweepPlace, command: 'start' | 'resume', count: number): Launch {
  const log = join(place.folder, `launch-${count}.log`);
  const out = createWriteStream(log);
  const child = spawn(process.execPath, [CLI, command, place.specId], { cwd: place.repo, env: place.env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.pipe(out);
  child.stderr?.pipe(out);
  const exit = new Promise<number | null>((done) => child.once('close', (code) => done(code)));
  return { child, log, exit };
}

function logTail(launch: Launch): string {
  return readFileSync(launch.log, 'utf8').trimEnd().split('\n').slice(-SHOWN_LOG_LINES).join('\n');
}

function running(launch: Launch): boolean {
  return launch.child.exitCode === null && launch.child.signalCode === null;
}

async function killed(launch: Launch): Promise<void> {
  launch.child.kill('SIGKILL');
  await launch.exit;
}

async function killedAfter(item: string, launch: Launch, store: RunStore, specId: string): Promise<KillEnd> {
  const deadline = Date.now() + KILL_DEADLINE_MS;
  for (;;) {
    const before = running(launch);
    if (doneOf(await store.latest(specId)).includes(item) && running(launch)) {
      await killed(launch);
      return 'killed';
    }
    if (!before) {
      await launch.exit;
      return 'exited';
    }
    if (Date.now() > deadline) {
      await killed(launch);
      return 'timed out';
    }
    await pause(POLL_MS);
  }
}

async function exitedWithin(launch: Launch): Promise<boolean> {
  return Promise.race([launch.exit.then(() => true), pause(KILL_DEADLINE_MS, false, { ref: false })]);
}

function killFaults(end: KillEnd, aimed: string, launch: Launch): string[] {
  if (end === 'exited') return [`the run exited with ${launch.child.exitCode} before the kill\n${logTail(launch)}`];
  if (end === 'timed out') return [`${aimed} got no mark within ${KILL_DEADLINE_MS / 1_000} s, so the sweep killed the run\n${logTail(launch)}`];
  return [];
}

type Verdict = { readonly line: string; readonly faults: readonly string[] };

function shown(verdict: Verdict): string {
  return verdict.faults.length === 0 ? verdict.line : `${verdict.line}: ${verdict.faults.join('; ')}`;
}

class CloseKillSweep {
  readonly #place: SweepPlace;
  readonly #stores: DatabaseExecutionStores;
  readonly #store: RunStore;
  #kills = 0;
  #command: 'start' | 'resume' = 'start';

  constructor(place: SweepPlace) {
    this.#place = place;
    this.#stores = new DatabaseExecutionStores({ url: runStatePlaces(xdgFolders({}, place.home).state).storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
    this.#store = runStoreOf(this.#stores);
  }

  async #row(): Promise<RunSnapshot | undefined> {
    return this.#store.latest(this.#place.specId);
  }

  #launched(): Launch {
    const launch = launched(this.#place, this.#command, this.#kills + 1);
    this.#command = 'resume';
    return launch;
  }

  async storedRow(): Promise<Verdict> {
    const row = await this.#row();
    if (row) this.#command = 'resume';
    const gap = closeGap(doneOf(row));
    return { line: `${this.#place.specId}: the stored row, logs in ${this.#place.folder}`, faults: gap ? [gap] : [] };
  }

  async killAt(aimed: string): Promise<Verdict> {
    if (doneOf(await this.#row()).includes(aimed)) {
      const before = this.#kills === 0 ? 'the sweep' : `kill ${this.#kills} landed`;
      return { line: `${aimed}: no kill of its own, it finished before ${before}`, faults: [] };
    }
    const launch = this.#launched();
    this.#kills += 1;
    const end = await killedAfter(aimed, launch, this.#store, this.#place.specId);
    const done = doneOf(await this.#row());
    const gap = closeGap(done);
    const faults = [...(gap ? [gap] : []), ...killFaults(end, aimed, launch)];
    return { line: `kill ${this.#kills}: aimed at ${aimed}, last finished ${lastFinished(done)}`, faults };
  }

  async atTheEnd(): Promise<Verdict> {
    const last = (await this.#row())?.status === 'success' ? undefined : this.#launched();
    const stalled = last ? !(await exitedWithin(last)) : false;
    if (last && stalled) await killed(last);
    const row = await this.#row();
    const done = doneOf(row);
    const gap = closeGap(done);
    const faults = [
      ...(gap ? [gap] : []),
      ...(stalled && last ? [`the last resume did not end within ${KILL_DEADLINE_MS / 1_000} s, so the sweep killed it`] : []),
      ...(row?.status === 'success' && done.length === CLOSE_ORDER.length ? [] : [`the run did not finish the close${last ? `\n${logTail(last)}` : ''}`]),
    ];
    return { line: `at the end: status ${row?.status ?? 'none'}, ${done.length} of ${CLOSE_ORDER.length} close items finished`, faults };
  }

  close(): void {
    this.#stores.close();
  }
}

async function swept(sweep: CloseKillSweep): Promise<boolean> {
  const steps = [() => sweep.storedRow(), ...CLOSE_ORDER.map((item) => () => sweep.killAt(item)), () => sweep.atTheEnd()];
  for (const step of steps) {
    const verdict = await step();
    process.stdout.write(`${shown(verdict)}\n`);
    if (verdict.faults.length > 0) return false;
  }
  return true;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { home: { type: 'string' }, repo: { type: 'string' } } });
  const specId = positionals[0];
  if (!specId) throw new Error('close-kill-sweep: name the spec, for example SF-QA-2');
  const sweep = new CloseKillSweep(sweepPlace(specId, resolve(values.home ?? STAND_IN_HOME), resolve(values.repo ?? QA_SCRATCH)));
  try {
    process.exitCode = (await swept(sweep)) ? 0 : 1;
  } finally {
    sweep.close();
  }
}
