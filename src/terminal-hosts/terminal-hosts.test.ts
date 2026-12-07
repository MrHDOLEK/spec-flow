import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXIT, type CliDeps } from '../cli/cli-command.ts';
import { command as watchCommand, watchProgress } from '../cli/watch.ts';
import { usageLine } from '../cli-help/help-pages.ts';
import { MemoryRunStore, newSnapshot } from '../mastra/workflows/run-store.ts';
import { streamProgress } from '../run-progress/progress-line.ts';
import { progressLogPath } from '../run-progress/progress-log.ts';
import { ProgressPrinter } from '../run-progress/progress-printer.ts';
import { hostStandIn, type HostStandIn } from './host-stand-in.fixture.ts';
import { terminalHosts } from './terminal-hosts.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../secret-redaction/secret-redaction.ts';

const folders: string[] = [];

function standIn(names?: string[], exitCode?: number, body?: string, trap?: string): HostStandIn {
  const stand = hostStandIn(names, exitCode, body, trap);
  folders.push(stand.folder);
  return stand;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type RexBlock = { block_id: string; label: string };

function rexWithBlocks(blocks: RexBlock[]): { folder: string; state: string; calls: string } {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-rex-'));
  folders.push(folder);
  const state = join(folder, 'blocks.json');
  const calls = join(folder, 'calls.log');
  writeFileSync(state, JSON.stringify(blocks));
  const rex = join(folder, 'rex');
  writeFileSync(
    rex,
    [
      `#!${process.execPath}`,
      `const fs = require('node:fs');`,
      `const args = process.argv.slice(2);`,
      `fs.appendFileSync(${JSON.stringify(calls)}, ['rex', ...args].join(' ') + '\\n');`,
      `let blocks = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8'));`,
      `const after = (flag) => args[args.indexOf(flag) + 1];`,
      `if (args[0] === 'block' && args[1] === 'ls') process.stdout.write(JSON.stringify({ blocks }));`,
      `if (args[0] === 'block' && args[1] === 'close') blocks = blocks.filter((b) => !args.includes(b.block_id));`,
      `if (args[0] === 'split') {`,
      `  const anchor = after('-b');`,
      `  if (blocks.filter((b) => b.block_id === anchor || b.label === anchor).length !== 1) process.exit(3);`,
      `  blocks.push({ block_id: 'block:new-' + blocks.length, label: after('--label') });`,
      `}`,
      `fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify(blocks));`,
    ].join('\n'),
  );
  chmodSync(rex, 0o755);
  return { folder, state, calls };
}

describe('hosts', { timeout: PROCESS_TEST_MS }, () => {
  it('hosts: inside Rex the run opens one side block that runs spec-run watch', async () => {
    const stand = standIn();
    const hosts = terminalHosts({ PATH: stand.path, TERM_PROGRAM: 'rex', REX_BLOCK: 'b7' });
    await hosts.runOpened('ZZ-4');
    await hosts.runOpened('ZZ-4');
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    const launcher = resolve(import.meta.dirname, '..', '..', 'bin', 'spec-run');
    expect(existsSync(launcher)).toBe(true);
    expect(stand.calls()).toEqual(['rex block ls --json', `rex split -b b7 --split=right --label spec-run-ZZ-4 --focus=false -- ${launcher} watch ZZ-4`]);
  });

  it('hosts: a second start in one Rex session replaces the side block of the run, so the panel finds one anchor', async () => {
    const { folder, state, calls } = rexWithBlocks([
      { block_id: 'b7', label: 'shell' },
      { block_id: 'block:old-side', label: 'spec-run-ZZ-7' },
      { block_id: 'block:old-panel', label: 'spec-run-ZZ-7-analyst' },
    ]);
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: `${folder}:/usr/bin:/bin`, TERM_PROGRAM: 'rex', REX_BLOCK: 'b7' }, { warn: (line) => warnings.push(line), watchCommand: ['spec-run'] });
    await hosts.runOpened('ZZ-7');
    await hosts.agentStarted?.({ specId: 'ZZ-7', actor: 'analyst', step: 'work' });
    expect(warnings).toEqual([]);
    const labels = (JSON.parse(readFileSync(state, 'utf8')) as { label: string }[]).map((block) => block.label);
    expect(labels.filter((label) => label === 'spec-run-ZZ-7')).toHaveLength(1);
    expect(labels).toContain('spec-run-ZZ-7-analyst');
    expect(readFileSync(calls, 'utf8')).toContain('rex block close block:old-side block:old-panel\n');
  });

  it("hosts: a start closes the old run's actor and slice panels of its spec, never the caller's block or another spec's", async () => {
    const { folder, state } = rexWithBlocks([
      { block_id: 'b7', label: 'spec-run-ZZ-7-developer' },
      { block_id: 'block:old-side', label: 'spec-run-ZZ-7' },
      { block_id: 'block:old-panel', label: 'spec-run-ZZ-7-analyst' },
      { block_id: 'block:old-slice', label: 'spec-run-ZZ-7-S1' },
      { block_id: 'block:other-side', label: 'spec-run-ZZ-70' },
      { block_id: 'block:other-panel', label: 'spec-run-ZZ-70-analyst' },
    ]);
    await terminalHosts({ PATH: `${folder}:/usr/bin:/bin`, TERM_PROGRAM: 'rex', REX_BLOCK: 'b7' }, { watchCommand: ['spec-run'] }).runOpened('ZZ-7');
    const kept = (JSON.parse(readFileSync(state, 'utf8')) as RexBlock[]).map((block) => block.block_id);
    expect(kept).toEqual(['b7', 'block:other-side', 'block:other-panel', 'block:new-3']);
  });

  it('hosts: a start of an ID that other spec IDs begin with closes only its own side block and panels', async () => {
    const { folder, state } = rexWithBlocks([
      { block_id: 'b7', label: 'shell' },
      { block_id: 'block:own-side', label: 'spec-run-ZZ' },
      { block_id: 'block:own-panel', label: 'spec-run-ZZ-analyst' },
      { block_id: 'block:own-slice', label: 'spec-run-ZZ-S1' },
      { block_id: 'block:seven-side', label: 'spec-run-ZZ-7' },
      { block_id: 'block:seven-panel', label: 'spec-run-ZZ-7-analyst' },
      { block_id: 'block:seventy-slice', label: 'spec-run-ZZ-70-S1' },
    ]);
    await terminalHosts({ PATH: `${folder}:/usr/bin:/bin`, TERM_PROGRAM: 'rex', REX_BLOCK: 'b7' }, { watchCommand: ['spec-run'] }).runOpened('ZZ');
    const kept = (JSON.parse(readFileSync(state, 'utf8')) as RexBlock[]).map((block) => block.block_id);
    expect(kept).toEqual(['b7', 'block:seven-side', 'block:seven-panel', 'block:seventy-slice', 'block:new-4']);
  });

  it("hosts: a start never closes the caller's own Rex block, whatever its label", async () => {
    const { folder, state, calls } = rexWithBlocks([{ block_id: 'b7', label: 'spec-run-ZZ-7' }]);
    await terminalHosts({ PATH: `${folder}:/usr/bin:/bin`, TERM_PROGRAM: 'rex', REX_BLOCK: 'b7' }, { watchCommand: ['spec-run'] }).runOpened('ZZ-7');
    expect(readFileSync(calls, 'utf8')).not.toContain('rex block close');
    expect((JSON.parse(readFileSync(state, 'utf8')) as { block_id: string }[]).map((block) => block.block_id)).toContain('b7');
  });

  it('hosts: rex and hc get the host names and no other value, never the vault key', async () => {
    const stand = standIn();
    const env = {
      PATH: stand.path,
      HOME: '/home/owner',
      REX_BLOCK: 'b7',
      REX_SERVER: 'local',
      HC_TERMINAL_ID: 't7',
      HC_SOCKET: '/tmp/hc.sock',
      SPEC_VAULT_KEY: 'vault-key-value',
      OP_SERVICE_ACCOUNT_TOKEN: 'token-value',
      GH_TOKEN: 'gh-value',
    };
    const hosts = terminalHosts(env);
    await hosts.runOpened('ZZ-4');
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'qa', step: 'work' });
    for (const name of ['rex', 'hc']) {
      const seen = stand.environment(name).join('\n');
      expect(seen).not.toContain('vault-key-value');
      expect(seen).not.toContain('token-value');
      expect(seen).not.toContain('gh-value');
      expect(seen).toContain('REX_BLOCK=b7');
      expect(seen).toContain('HC_SOCKET=/tmp/hc.sock');
      expect(seen).toContain('HOME=/home/owner');
    }
  });

  it('hosts: a host that ignores SIGTERM is killed after the grace time', async () => {
    const stand = standIn(['hc'], 0, 'while true; do sleep 0.05; done', "trap '' TERM");
    const warnings: string[] = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { warn: (line) => warnings.push(line), callMs: 2000, graceMs: 200 });
      const ended = hosts.stepStarted({ specId: 'ZZ-4', actor: 'qa', step: 'work' });
      while (!stand.ready('hc')) await new Promise((next) => setImmediate(next));
      vi.advanceTimersByTime(2000);
      vi.advanceTimersByTime(200);
      await ended;
    } finally {
      vi.useRealTimers();
    }
    expect(warnings).toEqual(['hc not reached: exit SIGKILL']);
  });

  it('hosts: spec-run watch reads no secret and calls no vault', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const calls = join(home, 'shim.log');
    for (const name of ['op', 'obsidian', 'curl']) {
      const script = join(home, name);
      writeFileSync(script, `#!/bin/sh\necho ${name} "$@" >> "${calls}"\nexit 1\n`);
      chmodSync(script, 0o755);
    }
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 5, 9, 0, 0), specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started' });
    const cli = resolve(import.meta.dirname, '..', 'cli.ts');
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

  it('hosts: inside Herdr the run sets the labels spec, actor and step at each step', async () => {
    const stand = standIn();
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' });
    await hosts.runOpened('ZZ-4');
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'clarify' });
    expect(stand.calls()).toEqual([
      'hc label t7 spec=ZZ-4 actor=analyst step=work',
      'hc label t7 spec=ZZ-4 actor=analyst step=clarify',
    ]);
  });

  it('hosts: outside Rex and Herdr nothing runs', async () => {
    const stand = standIn();
    const hosts = terminalHosts({ PATH: stand.path });
    await hosts.runOpened('ZZ-4');
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    expect(stand.calls()).toEqual([]);
  });

  it('hosts: a host that fails or is missing gives a warning, never an error', async () => {
    const failing = standIn(['hc'], 3);
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: failing.path, HC_TERMINAL_ID: 't7', REX_BLOCK: 'b1' }, { warn: (line) => warnings.push(line) });
    await hosts.runOpened('ZZ-4');
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'qa', step: 'work' });
    expect(failing.calls()).toEqual(['hc label t7 spec=ZZ-4 actor=qa step=work']);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/^rex not reached: /);
    expect(warnings[1]).toBe('hc not reached: exit 3');
  });

  it('hosts: spec-run watch prints the progress log of the ID and follows it', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 5, 9, 0, 0), specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started' });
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

  it('hosts: a panel per agent opens in Rex or Herdr, shows its text and result lines, and closes at its end', async () => {
    const stand = standIn();
    const launcher = resolve(import.meta.dirname, '..', '..', 'bin', 'spec-run');
    await terminalHosts({ PATH: stand.path, TERM_PROGRAM: 'rex', REX_SESSION: 's3', REX_BLOCK: 'b7' }).agentStarted?.({ specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice' });
    await terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }).agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    expect(stand.calls()).toEqual([
      `rex split -s s3 -b spec-run-ZZ-4 --split=below --label spec-run-ZZ-4-S12 --focus=false -- ${launcher} watch ZZ-4 --actor S12 --until-end`,
      `hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst -- ${launcher} watch ZZ-4 --actor analyst --until-end`,
    ]);

    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    const at = new Date(2026, 11, 6, 9, 0, 0);
    const say = (slice: string | undefined, what: string) =>
      printer.event({ at, specId: 'ZZ-4', actor: slice ? 'developer' : 'analyst', ...(slice ? { slice } : {}), step: 'work', what });
    say(undefined, 'started: session s-1');
    say('S12', 'started: session s-2');
    for (const what of streamProgress({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reading the plan.' }] } })) say('S12', what);
    say(undefined, 'tool: Read {}');
    for (const what of streamProgress({ type: 'result', result: 'Slice built.', total_cost_usd: 0.5 })) say('S12', what);
    const printed: string[] = [];
    const store = new MemoryRunStore();
    await store.put(newSnapshot('ZZ-4', false));
    const deps = { env: { HOME: home }, store: () => store, print: (line: string) => printed.push(line), warn: () => {} } as unknown as CliDeps;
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

  it('hosts: a panel per agent closes when the run stops without an end line', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-watch-'));
    folders.push(home);
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    printer.event({ at: new Date(2026, 11, 6, 9, 0, 0), specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: 'started: session s-2' });
    const store = new MemoryRunStore();
    await store.put({ ...newSnapshot('ZZ-4', false), status: 'suspended' });
    const deps = { env: { HOME: home }, store: () => store, print: () => {}, warn: () => {} } as unknown as CliDeps;
    const stop = new AbortController();
    const watching = watchProgress(deps, ['ZZ-4', '--actor', 'S12', '--until-end'], stop.signal, 10);
    const ended = await Promise.race([watching, new Promise((still) => setTimeout(() => still('still watching'), 2000))]);
    stop.abort();
    await watching;
    expect(ended).toBe(EXIT.done);
  });
});
