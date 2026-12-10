import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { programsHolding, systemPrograms } from '#lib/spawned-programs/matching-programs.fixture.ts';
import { hostStandIn, type HostStandIn } from './host-stand-in.fixture.ts';
import { terminalHosts } from './terminal-hosts.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { installPath } from '#lib/install-root';

const folders: string[] = [];

function standIn(names?: string[], exitCode?: number, body?: string, trap?: string): HostStandIn {
  const stand = hostStandIn(names, exitCode, body, trap);
  folders.push(stand.folder);
  return stand;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const HERDR_LISTING = JSON.stringify({
  spaces: [
    { id: 'space-1', tabs: [{ id: 'tab-1', terminals: [{ terminal: 't1', pane: 'p1' }] }] },
    {
      id: 'space-2',
      tabs: [
        { id: 'tab-2', terminals: [{ terminal: 't2', pane: 'p2' }] },
        { id: 'tab-3', terminals: [{ terminal: 't3', pane: 'p3' }, { terminal: 't7', pane: 'p7' }] },
      ],
    },
  ],
});

function herdrAppAnswers(answer: string): string {
  return `if [ "$(basename "$0")" = herdr-app ]; then ${answer}; fi`;
}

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
      `const [autostart, ...args] = process.argv.slice(2);`,
      `fs.appendFileSync(${JSON.stringify(calls)}, ['rex', autostart, ...args].join(' ') + '\\n');`,
      `if (autostart !== '--autostart=false') process.exit(9);`,
      `let blocks = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8'));`,
      `const after = (flag) => args[args.indexOf(flag) + 1];`,
      `if (args[0] === 'block' && args[1] === 'ls') process.stdout.write(JSON.stringify({ blocks }));`,
      `const named = args.slice(2).filter((arg, at, all) => arg !== '-s' && all[at - 1] !== '-s');`,
      `if (args[0] === 'block' && args[1] === 'close') blocks = blocks.filter((b) => !named.includes(b.block_id));`,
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
    const launcher = installPath('bin', 'spec-run');
    expect(existsSync(launcher)).toBe(true);
    expect(stand.calls()).toEqual(['rex --autostart=false block ls -s b7 --json', `rex --autostart=false split -s b7 -b b7 --split=right --label spec-run-ZZ-4 --focus=false -- ${launcher} watch ZZ-4 --until-end`]);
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
    expect(readFileSync(calls, 'utf8')).toContain('rex --autostart=false block close -s b7 block:old-side block:old-panel\n');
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
    expect(readFileSync(calls, 'utf8')).not.toContain('block close');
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

  it('hosts: stop ends a stand-in that loops and ignores TERM', async () => {
    const stand = standIn(['hc'], 0, 'while true; do sleep 0.05; done', "trap '' TERM");
    const child = spawn(join(stand.folder, 'hc'), ['label', 't7'], { stdio: 'ignore' });
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
    while (!stand.ready('hc')) await new Promise((next) => setTimeout(next, 10));

    await stand.stop();

    expect(programsHolding(await systemPrograms.read(), [stand.folder])).toEqual([]);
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

  it("hosts: inside Herdr each agent's pane opens in the run's tab and moves no focus", async () => {
    const stand = standIn(['hc', 'herdr-app'], 0, herdrAppAnswers(`printf '%s' '${HERDR_LISTING}'`));
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { warn: (line) => warnings.push(line), watchCommand: ['spec-run'] });

    await hosts.agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    await hosts.agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', slice: 'analyst-critic', step: 'work' });

    expect(warnings).toEqual([]);
    expect(stand.calls()).toEqual([
      'herdr-app ls',
      'hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst --label herdr.space=space-2 --label herdr.tab=tab-3 -- spec-run watch ZZ-4 --actor analyst --until-end',
      'hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst-critic --label herdr.space=space-2 --label herdr.tab=tab-3 -- spec-run watch ZZ-4 --actor analyst-critic --until-end',
    ]);
  });

  it('hosts: without a Herdr window the panel runs in the background with one warning per run', async () => {
    const stand = standIn(['hc', 'herdr-app'], 0, herdrAppAnswers('exit 2'));
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { warn: (line) => warnings.push(line), watchCommand: ['spec-run'] });

    for (const actor of ['analyst', 'analyst-critic', 'researcher']) await hosts.agentStarted?.({ specId: 'ZZ-4', actor, step: 'work' });

    expect(warnings).toEqual(['herdr-app not reached: exit 2']);
    expect(stand.calls()).toEqual([
      'herdr-app ls',
      'hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst -- spec-run watch ZZ-4 --actor analyst --until-end',
      'hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst-critic -- spec-run watch ZZ-4 --actor analyst-critic --until-end',
      'hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=researcher -- spec-run watch ZZ-4 --actor researcher --until-end',
    ]);
  });

  it('hosts: without hc on PATH the run warns once', async () => {
    const stand = standIn(['herdr-app'], 0, `printf '%s' '${HERDR_LISTING}'`);
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { warn: (line) => warnings.push(line) });

    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    await hosts.agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    await hosts.stepStarted({ specId: 'ZZ-4', actor: 'analyst', step: 'clarify' });
    await hosts.agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', step: 'clarify' });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^hc not reached: /);
  });

  it('quiet pane: the agent pane reports that it opened in Rex and in Herdr', async () => {
    const stand = standIn();
    const place = { specId: 'ZZ-4', actor: 'analyst', step: 'work' };

    const opened = [
      await terminalHosts({ PATH: stand.path, TERM_PROGRAM: 'rex', REX_SESSION: 's3' }).agentStarted?.(place),
      await terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }).agentStarted?.(place),
    ];

    expect(opened).toEqual([true, true]);
  });

  it('quiet pane: no pane opens outside Rex and Herdr, or when the host call fails', async () => {
    const failing = standIn(['rex', 'hc', 'herdr-app'], 3);
    const place = { specId: 'ZZ-4', actor: 'analyst', step: 'work' };

    const opened = [
      await terminalHosts({ PATH: failing.path }).agentStarted?.(place),
      await terminalHosts({ PATH: failing.path, TERM_PROGRAM: 'rex' }).agentStarted?.(place),
      await terminalHosts({ PATH: failing.path, HC_TERMINAL_ID: 't7' }).agentStarted?.(place),
    ];

    expect(opened).toEqual([false, false, false]);
  });

  it('hosts: a panel per agent opens in Rex or Herdr with its role as the title, in the session of REX_BLOCK, else REX_SESSION', async () => {
    const stand = standIn();
    const launcher = installPath('bin', 'spec-run');
    const slice = { specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', label: 'developer 12' };
    const critic = { specId: 'ZZ-4', actor: 'architect', step: 'critique', label: 'critic of architect: scale' };
    await terminalHosts({ PATH: stand.path, TERM_PROGRAM: 'rex', REX_SESSION: 's3', REX_BLOCK: 'b7' }).agentStarted?.(slice);
    await terminalHosts({ PATH: stand.path, TERM_PROGRAM: 'rex', REX_SESSION: 's3' }).agentStarted?.(critic);
    await terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }).agentStarted?.(slice);
    await terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }).agentStarted?.(critic);
    expect(stand.calls()).toEqual([
      `rex --autostart=false split -s b7 -b spec-run-ZZ-4 --split=below --label spec-run-ZZ-4-S12 --focus=false -- ${launcher} watch ZZ-4 --actor S12 --title developer 12 --until-end`,
      `rex --autostart=false split -s s3 -b spec-run-ZZ-4 --split=below --label spec-run-ZZ-4-architect --focus=false -- ${launcher} watch ZZ-4 --actor architect --title critic of architect: scale --until-end`,
      `hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=S12 -- ${launcher} watch ZZ-4 --actor S12 --title developer 12 --until-end`,
      `hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=architect -- ${launcher} watch ZZ-4 --actor architect --title critic of architect: scale --until-end`,
    ]);
    const titles = stand.argumentLists().map((call) => call.slice(call.indexOf('--title') + 1, call.indexOf('--until-end')));
    expect(titles).toEqual([['developer 12'], ['critic of architect: scale'], ['developer 12'], ['critic of architect: scale']]);
  });
});

type RexLabelOptions = { serverLabel?: string; failInspect?: boolean; slowInspectMs?: number; failRename?: boolean; hangOn?: string; meetOn?: { label: string; mine: string; theirs: string } };

type RexLabelStandIn = { folder: string; label(): string; setLabel(label: string): void; calls(): string[] };

function rexWithLabel(label: string, options: RexLabelOptions = {}): RexLabelStandIn {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-rex-label-'));
  folders.push(folder);
  const state = join(folder, 'label.json');
  const calls = join(folder, 'calls.log');
  writeFileSync(state, JSON.stringify({ label }));
  const rex = join(folder, 'rex');
  writeFileSync(
    rex,
    [
      `#!${process.execPath}`,
      `const fs = require('node:fs');`,
      `const options = ${JSON.stringify({ serverLabel: '', ...options })};`,
      `const [autostart, ...args] = process.argv.slice(2);`,
      `fs.appendFileSync(${JSON.stringify(calls)}, ['rex', autostart, ...args].join(' ') + '\\n');`,
      `if (autostart !== '--autostart=false') process.exit(9);`,
      `const read = () => JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8')).label;`,
      `const until = (file, then) => { const end = Date.now() + 2000; const look = () => (fs.existsSync(file) ? then() : Date.now() > end ? process.exit(4) : setTimeout(look, 20)); look(); };`,
      `if (args[0] === 'session' && args[1] === 'inspect') {`,
      `  if (options.failInspect) process.exit(5);`,
      `  const answer = () => process.stdout.write(JSON.stringify({ id: 'session-1', label: read() }));`,
      `  if (options.slowInspectMs) setTimeout(answer, options.slowInspectMs);`,
      `  else answer();`,
      `}`,
      `if (args[0] === 'session' && args[1] === 'rename') {`,
      `  if (options.failRename) process.exit(3);`,
      `  const label = args[args.indexOf('--') + 1];`,
      `  fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify({ label: label === '' ? options.serverLabel : label }));`,
      `  if (label === options.hangOn) setTimeout(() => {}, 6000);`,
      `  if (options.meetOn && label === options.meetOn.label) { fs.writeFileSync(options.meetOn.mine, ''); until(options.meetOn.theirs, () => process.exit(0)); }`,
      `}`,
    ].join('\n'),
  );
  chmodSync(rex, 0o755);
  return {
    folder,
    label: () => (JSON.parse(readFileSync(state, 'utf8')) as { label: string }).label,
    setLabel: (next) => writeFileSync(state, JSON.stringify({ label: next })),
    calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean) : []),
  };
}

function herdrNames(listing: string, renameAnswer = ':'): string {
  return herdrAppAnswers(`case "$1" in ls) printf '%s' '${listing}' ;; do) ${renameAnswer} ;; esac`);
}

function renamedPanes(calls: string[]): unknown[] {
  const prefix = 'herdr-app do pane.rename ';
  return calls.filter((call) => call.startsWith(prefix)).map((call) => JSON.parse(call.slice(prefix.length)));
}

async function until(seen: () => boolean): Promise<void> {
  for (let tries = 0; tries < 250 && !seen(); tries += 1) await new Promise((next) => setTimeout(next, 20));
}

const IN_REX = { TERM_PROGRAM: 'rex', REX_BLOCK: 'block-7' };

describe('host names', { timeout: PROCESS_TEST_MS }, () => {
  it('host names: with renames off, runNamed and runClosed make no call', async () => {
    const stand = standIn(['hc', 'herdr-app'], 0, herdrNames(HERDR_LISTING));
    const rex = rexWithLabel('quiet-meadow');
    const hosts = terminalHosts({ PATH: `${rex.folder}:${stand.path}`, HC_TERMINAL_ID: 't7', ...IN_REX });

    await hosts.runNamed?.('ZZ-4');
    await hosts.runClosed?.();

    expect([...stand.calls(), ...rex.calls()]).toEqual([]);
  });

  it('host names: runNamed renames the pane that the one herdr-app ls lists for HC_TERMINAL_ID, and agentStarted lists no more', async () => {
    const stand = standIn(['hc', 'herdr-app'], 0, herdrNames(HERDR_LISTING));
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { renames: true, watchCommand: ['spec-run'] });

    await hosts.runNamed?.('ZZ-4');
    await hosts.agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });

    expect(stand.calls()).toEqual([
      'herdr-app ls',
      'herdr-app do pane.rename {"pane":"p7","name":"ZZ-4"}',
      'hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst --label herdr.space=space-2 --label herdr.tab=tab-3 -- spec-run watch ZZ-4 --actor analyst --until-end',
    ]);
  });

  it('host names: a name with a quote and a backslash reaches pane.rename as one JSON string', async () => {
    const stand = standIn(['herdr-app'], 0, herdrNames(HERDR_LISTING));
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { renames: true });

    await hosts.runNamed?.('ZZ-4 · fix "x" \\ y');

    expect(renamedPanes(stand.calls())).toEqual([{ pane: 'p7', name: 'ZZ-4 · fix "x" \\ y' }]);
  });

  it('host names: a terminal with no listed pane gets no pane.rename', async () => {
    const listing = JSON.stringify({ spaces: [{ id: 'space-1', tabs: [{ id: 'tab-1', terminals: [{ terminal: 't9' }] }] }] });
    const stand = standIn(['herdr-app'], 0, herdrNames(listing));
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't9' }, { renames: true });

    await hosts.runNamed?.('ZZ-4');
    await hosts.runClosed?.();

    expect(stand.calls()).toEqual(['herdr-app ls']);
  });

  it('host names: runClosed unnames the renamed pane with an empty name', async () => {
    const stand = standIn(['herdr-app'], 0, herdrNames(HERDR_LISTING));
    const hosts = terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }, { renames: true });

    await hosts.runNamed?.('ZZ-4');
    await hosts.runClosed?.();

    expect(renamedPanes(stand.calls())).toEqual([
      { pane: 'p7', name: 'ZZ-4' },
      { pane: 'p7', name: '' },
    ]);
  });

  it('host names: runNamed reads the Rex label once, then renames the session after --', async () => {
    const rex = rexWithLabel('quiet-meadow');
    const hosts = terminalHosts({ PATH: `${rex.folder}:/usr/bin:/bin`, ...IN_REX }, { renames: true });

    await hosts.runNamed?.('ZZ-4');
    await hosts.runNamed?.('-ZZ-4 · fix login');

    expect(rex.calls()).toEqual([
      'rex --autostart=false session inspect block-7 --json',
      'rex --autostart=false session rename block-7 -- ZZ-4',
      'rex --autostart=false session rename block-7 -- -ZZ-4 · fix login',
    ]);
  });

  it('host names: runClosed puts back an earlier Rex label that the run kept', async () => {
    const rex = rexWithLabel('quiet-meadow');
    const hosts = terminalHosts({ PATH: `${rex.folder}:/usr/bin:/bin`, ...IN_REX }, { renames: true });

    await hosts.runNamed?.('ZZ-4 · fix login');
    await hosts.runClosed?.();

    expect(rex.label()).toBe('quiet-meadow');
    expect(rex.calls().slice(2)).toEqual(['rex --autostart=false session inspect block-7 --json', 'rex --autostart=false session rename block-7 -- quiet-meadow']);
  });

  it('host names: an earlier Rex label in the form of a run title is put back as the empty label', async () => {
    const rex = rexWithLabel('SF-7 · old run', { serverLabel: 'quiet-meadow' });
    const hosts = terminalHosts({ PATH: `${rex.folder}:/usr/bin:/bin`, ...IN_REX }, { renames: true });

    await hosts.runNamed?.('SF-8');
    await hosts.runClosed?.();

    expect(rex.calls().at(-1)).toBe('rex --autostart=false session rename block-7 -- ');
    expect(rex.label()).toBe('quiet-meadow');
  });

  it('host names: runClosed leaves a Rex label that another run or the owner set', async () => {
    const rex = rexWithLabel('quiet-meadow');
    const hosts = terminalHosts({ PATH: `${rex.folder}:/usr/bin:/bin`, ...IN_REX }, { renames: true });

    await hosts.runNamed?.('SF-8 · x');
    rex.setLabel('other');
    await hosts.runClosed?.();

    expect(rex.label()).toBe('other');
    expect(rex.calls().filter((call) => call.includes('session rename'))).toEqual(['rex --autostart=false session rename block-7 -- SF-8 · x']);
  });

  it('host names: when the second run ends first, the session shows the server label and the first run leaves it', async () => {
    const rex = rexWithLabel('quiet-meadow', { serverLabel: 'quiet-meadow' });
    const env = { PATH: `${rex.folder}:/usr/bin:/bin`, ...IN_REX };
    const first = terminalHosts(env, { renames: true });
    const second = terminalHosts(env, { renames: true });

    await first.runNamed?.('SF-7');
    await second.runNamed?.('SF-8');
    await second.runClosed?.();
    const shownBetween = rex.label();
    await first.runClosed?.();

    expect([shownBetween, rex.label()]).toEqual(['quiet-meadow', 'quiet-meadow']);
    expect(rex.calls().filter((call) => call.includes('session rename'))).toEqual([
      'rex --autostart=false session rename block-7 -- SF-7',
      'rex --autostart=false session rename block-7 -- SF-8',
      'rex --autostart=false session rename block-7 -- ',
    ]);
  });

  it('host names: a failed Rex read renames no session and puts back nothing', async () => {
    const rex = rexWithLabel('quiet-meadow', { failInspect: true });
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: `${rex.folder}:/usr/bin:/bin`, ...IN_REX }, { renames: true, warn: (line) => warnings.push(line) });

    await hosts.runNamed?.('SF-8');
    await hosts.runNamed?.('SF-8 · x');
    await hosts.runClosed?.();

    expect(rex.calls()).toEqual(['rex --autostart=false session inspect block-7 --json']);
    expect(warnings).toEqual(['rex not reached: exit 5']);
  });

  it('host names: runClosed waits at most the close bound for a rename in flight, and puts back after a started rename', async () => {
    const stand = standIn(['herdr-app'], 0, herdrNames(HERDR_LISTING, `case "$3" in *'"name":""'*) ;; *) sleep 6 ;; esac`));
    const rex = rexWithLabel('quiet-meadow', { hangOn: 'SF-8 · x' });
    const hosts = terminalHosts({ PATH: `${rex.folder}:${stand.path}`, HC_TERMINAL_ID: 't7', ...IN_REX }, { renames: true, closeMs: 1000, closeGraceMs: 200 });

    const naming = hosts.runNamed?.('SF-8 · x');
    await until(() => rex.label() === 'SF-8 · x' && renamedPanes(stand.calls()).length === 1);
    const started = performance.now();
    await hosts.runClosed?.();
    const closeTook = performance.now() - started;
    await naming;

    expect(closeTook).toBeLessThan(5000);
    expect(rex.label()).toBe('quiet-meadow');
    expect(renamedPanes(stand.calls())).toEqual([
      { pane: 'p7', name: 'SF-8 · x' },
      { pane: 'p7', name: '' },
    ]);
  });

  it('host names: a rename still waiting on its listing or its label read at the close renames nothing', async () => {
    const stand = standIn(['herdr-app'], 0, herdrAppAnswers(`case "$1" in ls) sleep 2; printf '%s' '${HERDR_LISTING}' ;; esac`));
    const rex = rexWithLabel('quiet-meadow', { slowInspectMs: 2000 });
    const hosts = terminalHosts({ PATH: `${rex.folder}:${stand.path}`, HC_TERMINAL_ID: 't7', ...IN_REX }, { renames: true, closeMs: 200, closeGraceMs: 100 });

    const naming = hosts.runNamed?.('SF-8');
    await until(() => stand.ready('herdr-app') && rex.calls().length === 1);
    const started = performance.now();
    await hosts.runClosed?.();
    const closeTook = performance.now() - started;
    await naming;

    expect(closeTook).toBeLessThan(1500);
    expect(stand.calls()).toEqual(['herdr-app ls']);
    expect(rex.calls()).toEqual(['rex --autostart=false session inspect block-7 --json']);
  });

  it('host names: runClosed runs the Herdr call and the Rex calls at the same time', async () => {
    const herdrMark = join(mkdtempSync(join(tmpdir(), 'spec-run-meet-')), 'herdr');
    folders.push(dirname(herdrMark));
    const rexMark = join(dirname(herdrMark), 'rex');
    const meet = `case "$3" in *'"name":""'*) : > '${herdrMark}'; i=0; while [ ! -f '${rexMark}' ]; do i=$((i+1)); [ $i -gt 100 ] && exit 4; sleep 0.02; done ;; esac`;
    const stand = standIn(['herdr-app'], 0, herdrNames(HERDR_LISTING, meet));
    const rex = rexWithLabel('quiet-meadow', { meetOn: { label: 'quiet-meadow', mine: rexMark, theirs: herdrMark } });
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: `${rex.folder}:${stand.path}`, HC_TERMINAL_ID: 't7', ...IN_REX }, { renames: true, warn: (line) => warnings.push(line) });

    await hosts.runNamed?.('SF-8');
    await hosts.runClosed?.();

    expect(warnings).toEqual([]);
    expect(rex.label()).toBe('quiet-meadow');
    expect(renamedPanes(stand.calls()).at(-1)).toEqual({ pane: 'p7', name: '' });
  });

  it('host names: runClosed runs its calls at most once per run, and a name after it makes no call', async () => {
    const stand = standIn(['herdr-app'], 0, herdrNames(HERDR_LISTING));
    const rex = rexWithLabel('quiet-meadow');
    const hosts = terminalHosts({ PATH: `${rex.folder}:${stand.path}`, HC_TERMINAL_ID: 't7', ...IN_REX }, { renames: true });

    await hosts.runNamed?.('SF-8');
    await Promise.all([hosts.runClosed?.(), hosts.runClosed?.()]);
    await hosts.runClosed?.();
    await hosts.runNamed?.('SF-8 · after the end');

    expect(renamedPanes(stand.calls())).toHaveLength(2);
    expect(rex.calls()).toHaveLength(4);
  });

  it('host names: a failed pane.rename or session rename warns once and ends no step', async () => {
    const stand = standIn(['hc', 'herdr-app'], 0, herdrNames(HERDR_LISTING, 'exit 3'));
    const rex = rexWithLabel('quiet-meadow', { failRename: true });
    const warnings: string[] = [];
    const hosts = terminalHosts({ PATH: `${rex.folder}:${stand.path}`, HC_TERMINAL_ID: 't7', ...IN_REX }, { renames: true, warn: (line) => warnings.push(line), watchCommand: ['spec-run'] });

    await hosts.runNamed?.('SF-8');
    await hosts.runNamed?.('SF-8 · x');
    await hosts.stepStarted({ specId: 'SF-8', actor: 'analyst', step: 'work' });
    await hosts.runClosed?.();

    expect(warnings.sort()).toEqual(['herdr-app not reached: exit 3', 'rex not reached: exit 3']);
    expect(stand.calls()).toContain('hc label t7 spec=SF-8 actor=analyst step=work');
  });
});
