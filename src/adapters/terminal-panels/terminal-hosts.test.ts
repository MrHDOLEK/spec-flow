import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    const launcher = installPath('bin', 'spec-run');
    expect(existsSync(launcher)).toBe(true);
    expect(stand.calls()).toEqual(['rex block ls --json', `rex split -b b7 --split=right --label spec-run-ZZ-4 --focus=false -- ${launcher} watch ZZ-4 --until-end`]);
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

  it('hosts: a panel per agent opens in Rex or Herdr', async () => {
    const stand = standIn();
    const launcher = installPath('bin', 'spec-run');
    await terminalHosts({ PATH: stand.path, TERM_PROGRAM: 'rex', REX_SESSION: 's3', REX_BLOCK: 'b7' }).agentStarted?.({ specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice' });
    await terminalHosts({ PATH: stand.path, HC_TERMINAL_ID: 't7' }).agentStarted?.({ specId: 'ZZ-4', actor: 'analyst', step: 'work' });
    expect(stand.calls()).toEqual([
      `rex split -s s3 -b spec-run-ZZ-4 --split=below --label spec-run-ZZ-4-S12 --focus=false -- ${launcher} watch ZZ-4 --actor S12 --until-end`,
      `hc run --bg --rm --no-notify --label spec=ZZ-4 --label actor=analyst -- ${launcher} watch ZZ-4 --actor analyst --until-end`,
    ]);
  });
});
