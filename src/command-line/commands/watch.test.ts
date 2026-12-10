import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, type CliDeps } from './cli-command.ts';
import { command as watchCommand, watchProgress } from './watch.ts';
import { usageLine } from '#lib/command-help';
import { streamProgress } from '#adapters/coding-agent';
import { ProgressPrinter, progressLogPath } from '#adapters/progress-log-file';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { installPath } from '#lib/install-root';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';
import type { ExecutionViewFactory } from '#engine/api';
import type { RunSnapshot, RunStore } from '#processes/spec-flow/api';

const folders: string[] = [];
const WATCH_WINDOW_MS = 2000;

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function watchHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
  folders.push(home);
  return home;
}

async function watchedFor(deps: CliDeps, args: string[]): Promise<number | 'still watching'> {
  const stop = new AbortController();
  const watching = watchProgress(deps, args, stop.signal, 10);
  try {
    return await Promise.race([watching, new Promise<'still watching'>((still) => setTimeout(() => still('still watching'), WATCH_WINDOW_MS))]);
  } finally {
    stop.abort();
    await watching.catch(() => undefined);
  }
}

describe('watch', { timeout: PROCESS_TEST_MS }, () => {
  it('watch: spec-run watch reads no secret and calls no vault', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const calls = join(home, 'shim.log');
    for (const name of ['op', 'obsidian', 'curl']) {
      const script = join(home, name);
      writeFileSync(script, `#!/bin/sh\necho ${name} "$@" >> "${calls}"\nexit 1\n`);
      chmodSync(script, 0o755);
    }
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 5, 9, 0, 0), subject: 'ZZ-4', stage: 'analyst', step: 'work', what: 'started' });
    const cli = installPath('src', 'cli.ts');
    const child = spawn(process.execPath, [cli, 'watch', 'ZZ-4'], {
      env: { PATH: `${home}:/usr/bin:/bin`, HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += String(chunk);
    });
    const ended = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
    const deadline = Date.now() + 10_000;
    while (!out.includes('analyst work: started') && Date.now() < deadline) await new Promise((wait) => setTimeout(wait, 20));
    child.kill('SIGTERM');
    expect(await ended).toBe(0);
    expect(out.trim()).toBe('2026-12-05 09:00:00 analyst work: started');
    expect(existsSync(calls) ? readFileSync(calls, 'utf8') : '').toBe('');
  });

  it('watch: spec-run watch prints the progress log of the ID and follows it', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 5, 9, 0, 0), subject: 'ZZ-4', stage: 'analyst', step: 'work', what: 'started' });
    const printed: string[] = [];
    const deps = { env: { HOME: home }, print: (line: string) => printed.push(line), warn: () => {} } as unknown as CliDeps;
    const stop = new AbortController();
    const watching = watchProgress(deps, ['ZZ-4'], stop.signal, 10);
    const deadline = Date.now() + 2000;
    while (printed.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
    stop.abort();
    expect(await watching).toBe(EXIT.done);
    expect(printed).toEqual(['2026-12-05 09:00:00 analyst work: started']);
    expect(usageLine('spec-run', [watchCommand.spec])).toBe('spec-run watch <ID> [options]');
    await expect(watchProgress(deps, [], stop.signal, 10)).rejects.toThrow('watch takes one spec ID');
  });

  it('stderr route: watch skips the log: lines of stage view, which the progress log keeps', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const at = new Date(2026, 11, 5, 9, 0, 0);
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor(), now: () => at });
    printer.event({ at, subject: 'ZZ-4', stage: 'analyst', step: 'work', what: 'started' });
    printer.logged('view', '(node:7) Warning: a library line');
    printer.event({ at, subject: 'ZZ-4', stage: 'analyst', step: 'work', what: 'log: work written' });
    const printed: string[] = [];
    const deps = { env: { HOME: home }, print: (line: string) => printed.push(line), warn: () => {} } as unknown as CliDeps;
    const stop = new AbortController();

    const watching = watchProgress(deps, ['ZZ-4'], stop.signal, 10);
    const deadline = Date.now() + 2000;
    while (printed.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
    stop.abort();
    await watching;

    expect(printed).toEqual(['2026-12-05 09:00:00 analyst work: started', '2026-12-05 09:00:00 analyst work: log: work written']);
    expect(readFileSync(progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), 'utf8')).toContain('view -: log: (node:7) Warning: a library line');
  });

  it('watch: a panel per agent shows its text and result lines, and closes at its end', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    const at = new Date(2026, 11, 6, 9, 0, 0);
    const say = (slice: string | undefined, what: string) =>
      printer.event({ at, subject: 'ZZ-4', stage: slice ? 'developer' : 'analyst', ...(slice ? { lane: slice } : {}), step: 'work', what });
    say(undefined, 'started: session s-1');
    say('S12', 'started: session s-2');
    for (const what of streamProgress({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reading the plan.' }] } })) say('S12', what);
    say(undefined, 'tool: Read {}');
    for (const what of streamProgress({ type: 'result', result: 'Slice built.', total_cost_usd: 0.5 })) say('S12', what);
    const printed: string[] = [];
    const store = memoryRunStore();
    await store.save(freshSnapshot('ZZ-4', false));
    const deps = { env: { HOME: home }, store: () => store, claims: () => standInClaims(tmpdir()), print: (line: string) => printed.push(line), warn: () => {} } as unknown as CliDeps;
    const stop = new AbortController();
    const watching = watchProgress(deps, ['ZZ-4', '--actor', 'S12', '--until-end'], stop.signal, 10);
    const ended = await Promise.race([watching, new Promise((still) => setTimeout(() => still('still watching'), 2000))]);
    stop.abort();
    await watching;
    expect(ended).toBe(EXIT.done);
    expect(printed).toEqual([
      '2026-12-06 09:00:00 developer/S12 work: started: session s-2',
      '2026-12-06 09:00:00 developer/S12 work: text: Reading the plan.',
      '2026-12-06 09:00:00 developer/S12 work: result: Slice built.',
      '2026-12-06 09:00:00 developer/S12 work: ended: cost $0.50',
    ]);
  });

  it('watch: a panel per agent closes when the run stops without an end line', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 6, 9, 0, 0), subject: 'ZZ-4', stage: 'developer', lane: 'S12', step: 'slice', what: 'started: session s-2' });
    const store = memoryRunStore();
    await store.save({ ...freshSnapshot('ZZ-4', false), status: 'suspended' });
    const deps = { env: { HOME: home }, store: () => store, claims: () => standInClaims(tmpdir()), print: () => {}, warn: () => {} } as unknown as CliDeps;
    const stop = new AbortController();
    const watching = watchProgress(deps, ['ZZ-4', '--actor', 'S12', '--until-end'], stop.signal, 10);
    const ended = await Promise.race([watching, new Promise((still) => setTimeout(() => still('still watching'), 2000))]);
    stop.abort();
    await watching;
    expect(ended).toBe(EXIT.done);
  });

  it('watch: --until-end without --actor ends when the run suspends', async () => {
    const home = watchHome();
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 10, 9, 0, 0), subject: 'ZZ-4', stage: 'analyst', step: 'work', what: 'started: session s-1' });
    const store = memoryRunStore();
    await store.save({ ...freshSnapshot('ZZ-4', false), status: 'suspended' });
    const deps = { env: { HOME: home }, store: () => store, claims: () => standInClaims(tmpdir()), print: () => {}, warn: () => {} } as unknown as CliDeps;

    const ended = watchedFor(deps, ['ZZ-4', '--until-end']);

    await expect(ended).resolves.toBe(EXIT.done);
  });

  it('watch: --until-end ends after the title read and three checks with no row', async () => {
    let reads = 0;
    const store = {
      latest: async () => {
        reads += 1;
        return undefined;
      },
    };
    const deps = { env: { HOME: watchHome() }, store: () => store, claims: () => standInClaims(tmpdir()), print: () => {}, warn: () => {} } as unknown as CliDeps;

    const ended = watchedFor(deps, ['ZZ-4', '--until-end']);

    await expect(ended).resolves.toBe(EXIT.done);
    expect(reads).toBe(4);
  });

  it('watch: --until-end ends after the title read and three failed checks', async () => {
    let reads = 0;
    const store = {
      latest: async () => {
        reads += 1;
        throw new Error('the run store does not open');
      },
    };
    const deps = { env: { HOME: watchHome() }, store: () => store, claims: () => standInClaims(tmpdir()), print: () => {}, warn: () => {} } as unknown as CliDeps;

    const ended = watchedFor(deps, ['ZZ-4', '--until-end']);

    await expect(ended).resolves.toBe(EXIT.done);
    expect(reads).toBe(4);
  });

  it('watch: --until-end ends after three checks whose run status read fails', async () => {
    let statusReads = 0;
    const running = { latest: async () => freshSnapshot('ZZ-4', false) };
    const claims = {
      opening: {
        statusOf: () => {
          statusReads += 1;
          throw new Error('the run claims do not open');
        },
      },
    };
    const deps = { env: { HOME: watchHome() }, store: () => running, claims: () => claims, print: () => {}, warn: () => {} } as unknown as CliDeps;

    const ended = watchedFor(deps, ['ZZ-4', '--until-end']);

    await expect(ended).resolves.toBe(EXIT.done);
    expect(statusReads).toBe(3);
  });

  it('watch: --until-end without --actor goes on past the end line of one agent', async () => {
    const home = watchHome();
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    const say = (what: string) => printer.event({ at: new Date(2026, 11, 10, 9, 0, 0), subject: 'ZZ-4', stage: 'analyst', step: 'work', what });
    say('started: session s-1');
    for (const what of streamProgress({ type: 'result', result: 'Analysis done.', total_cost_usd: 0.5 })) say(what);
    const running = { latest: async () => freshSnapshot('ZZ-4', false) };
    const claims = { opening: { statusOf: () => 'running' } };
    const deps = { env: { HOME: home }, store: () => running, claims: () => claims, print: () => {}, warn: () => {} } as unknown as CliDeps;

    const ended = watchedFor(deps, ['ZZ-4', '--until-end']);

    await expect(ended).resolves.toBe('still watching');
  });

  it('watch title: at its start the watch sets the pane title of its role, or the run title with no --title', async () => {
    const watched = await titleWatch({ runName: 'fix login' });
    const plain = await titleWatch({ runName: 'fix login', title: undefined });

    await until(() => watched.titles.length > 0 && plain.titles.length > 0);
    await watched.stop();
    await plain.stop();

    expect([watched.titles[0], plain.titles[0]]).toEqual(['developer 2 · ZZ-4 · fix login', 'ZZ-4 · fix login']);
  });

  it('watch title: a new run name in the row sets the title again, without --until-end', async () => {
    const watched = await titleWatch({});
    await until(() => watched.titles.length > 0);

    await watched.store.save({ ...watched.row, runName: 'other name' });

    await until(() => watched.titles.length > 1);
    await watched.stop();
    expect(watched.titles).toEqual(['developer 2 · ZZ-4', 'developer 2 · ZZ-4 · other name']);
  });

  it('watch title: with --until-end the title follows the row, and the run stop still ends the watch', async () => {
    const watched = await titleWatch({ runName: 'fix login', untilEnd: true });
    await until(() => watched.titles.length > 0);
    await watched.store.save({ ...watched.row, runName: 'other name' });
    await until(() => watched.titles.length > 1);

    await watched.store.save({ ...watched.row, runName: 'other name', status: 'suspended' });

    expect(await Promise.race([watched.watching, new Promise((still) => setTimeout(() => still('still watching'), 2000))])).toBe(EXIT.done);
    await watched.stop();
    expect(watched.titles).toEqual(['developer 2 · ZZ-4 · fix login', 'developer 2 · ZZ-4 · other name']);
  });

  it('watch title: a failed row read leaves the title and stops no watch', async () => {
    const watched = await titleWatch({ runName: 'fix login' });
    await until(() => watched.titles.length > 0);
    watched.failing.reads = true;
    await watched.store.save({ ...watched.row, runName: 'other name' });
    await new Promise((wait) => setTimeout(wait, 100));
    const whileFailing = [...watched.titles];

    watched.failing.reads = false;

    await until(() => watched.titles.length > 1);
    await watched.stop();
    expect({ whileFailing, after: watched.titles }).toEqual({
      whileFailing: ['developer 2 · ZZ-4 · fix login'],
      after: ['developer 2 · ZZ-4 · fix login', 'developer 2 · ZZ-4 · other name'],
    });
  });

  it('watch title: no row read starts while the last one is pending, so a late answer sets no old title', async () => {
    const row = { ...freshSnapshot('ZZ-4', false), runName: 'fix login' };
    const answers: ((latest: RunSnapshot) => void)[] = [];
    let reads = 0;
    const store = {
      latest: async () => {
        reads += 1;
        if (reads === 1) return row;
        return new Promise<RunSnapshot>((answer) => answers.push(answer));
      },
    };
    const titles: string[] = [];
    const view: ExecutionViewFactory = () => ({ show: (event) => event.kind === 'title' && titles.push(event.text), close: () => {} });
    const deps = { env: { HOME: watchHome() }, store: () => store, claims: () => standInClaims(tmpdir()), print: () => {}, warn: () => {} } as unknown as CliDeps;
    const stopping = new AbortController();
    const watching = watchProgress(deps, ['ZZ-4'], stopping.signal, 10, async () => view);
    await until(() => answers.length > 0);
    await new Promise((wait) => setTimeout(wait, 100));
    const readsWhilePending = reads;

    answers[0]?.({ ...row, runName: 'other name' });
    await until(() => titles.length > 1);
    stopping.abort();
    await watching;
    for (const answer of answers) answer({ ...row, runName: 'late name' });

    expect({ readsWhilePending, titles }).toEqual({ readsWhilePending: 2, titles: ['ZZ-4 · fix login', 'ZZ-4 · other name'] });
  });
});

type TitleWatch = {
  titles: string[];
  store: RunStore;
  row: ReturnType<typeof freshSnapshot>;
  failing: { reads: boolean };
  watching: Promise<number>;
  stop(): Promise<void>;
};

async function titleWatch(options: { runName?: string; title?: string | undefined; untilEnd?: boolean }): Promise<TitleWatch> {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
  folders.push(home);
  const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
  printer.event({ at: new Date(2026, 11, 10, 9, 0, 0), subject: 'ZZ-4', stage: 'developer', lane: 'S2', step: 'slice', what: 'started: session s-2' });
  const saved = memoryRunStore();
  const row = { ...freshSnapshot('ZZ-4', false), ...(options.runName === undefined ? {} : { runName: options.runName }) };
  await saved.save(row);
  const failing = { reads: false };
  const store: RunStore = {
    latest: async (key) => {
      if (failing.reads) throw new Error('the row store is gone');
      return saved.latest(key);
    },
    save: (state) => saved.save(state),
    every: () => saved.every(),
  };
  const titles: string[] = [];
  const view: ExecutionViewFactory = () => ({
    show: (event) => {
      if (event.kind === 'title') titles.push(event.text);
    },
    close: () => {},
  });
  const deps = { env: { HOME: home }, store: () => store, claims: () => standInClaims(tmpdir()), print: () => {}, warn: () => {} } as unknown as CliDeps;
  const args = [
    'ZZ-4',
    ...('title' in options && options.title === undefined ? [] : ['--title', options.title ?? 'developer 2']),
    ...(options.untilEnd ? ['--actor', 'S2', '--until-end'] : []),
  ];
  const stopping = new AbortController();
  const watching = watchProgress(deps, args, stopping.signal, 10, async () => view);
  return {
    titles,
    store,
    row,
    failing,
    watching,
    stop: async () => {
      stopping.abort();
      await watching;
    },
  };
}

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
