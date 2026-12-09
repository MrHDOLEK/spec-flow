import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, type CliDeps } from './cli-command.ts';
import { command as watchCommand, watchProgress } from './watch.ts';
import { usageLine } from '../../lib/command-help/index.ts';
import { streamProgress } from '../../adapters/coding-agent/index.ts';
import { ProgressPrinter, progressLogPath } from '../../adapters/progress-log-file/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { installPath } from '../../lib/install-root/index.ts';
import { memoryRunStore } from '../../processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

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
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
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
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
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

  it('watch: a panel per agent shows its text and result lines, and closes at its end', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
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
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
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
});
