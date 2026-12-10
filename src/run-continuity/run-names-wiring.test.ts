import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { standInUserFile } from '#adapters/settings-files/machine-places.fixture.ts';
import { ExecutionScope } from '#engine/runtime';
import { SecretRedactor } from '#lib/secret-redaction';
import { ActorProcesses, LaunchLog } from '#adapters/coding-agent';
import { terminalHosts, type TerminalHosts } from '#adapters/terminal-panels';
import { hostStandIn } from '#adapters/terminal-panels/host-stand-in.fixture.ts';
import { LineChannel, terminalView, ViewChannel } from '#bridges/terminal-view';
import { ScreenStandIn, shows } from '#bridges/terminal-view/screen-stand-in.fixture.ts';
import { lineOrigin, ProgressPrinter, progressLogPath, showProgress } from '#adapters/progress-log-file';
import type { ProgressSink } from '#engine/io';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { ANSWERED_RUN_TEXTS, FOLLOWED_RUN_TEXTS, type LocalRunControl, type LocalRunDeps, localRunControl, processWiring } from '#command-line/start-up';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { fakeFlowRecord } from './flow-record.fixture.ts';
import { QUIET_SSH_AGENTS, standInRunDeps } from './run-deps.fixture.ts';
import { standInObjects } from './run-claims.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const HERDR_LISTING = JSON.stringify({ spaces: [{ id: 'space-1', tabs: [{ id: 'tab-1', terminals: [{ terminal: 't7', pane: 'p7' }] }] }] });

function herdrAnswers(renameAnswer: string): string {
  return `if [ "$(basename "$0")" = herdr-app ]; then case "$1" in ls) printf '%s' '${HERDR_LISTING}' ;; do) ${renameAnswer} ;; esac; fi`;
}

function folder(): string {
  const made = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-names-')));
  folders.push(made);
  return made;
}

type RunHosts = LocalRunDeps['hosts'];

type RunParts = { hosts: RunHosts; notices?: string[]; stopped?: () => void; progress?: ProgressSink };

function openedControl(parts: RunParts): LocalRunControl {
  const place = folder();
  const record = fakeFlowRecord('ZZ-1');
  const store = memoryRunStore();
  return localRunControl(
    {
      record,
      store,
      terminal: new ScriptedTerminal(),
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(place, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 30,
      today: () => '2026-12-10',
      ...standInRunDeps(place),
      hosts: parts.hosts,
      progress: parts.progress ?? { event: (event) => parts.notices?.push(event.what), hold: () => {}, release: () => {} },
      sshAgents: { ...QUIET_SSH_AGENTS, stopAll: async () => parts.stopped?.() },
    },
    new ExecutionScope(freshSnapshot('ZZ-1', false), (state) => store.save(state)),
  );
}

function recordingHosts(calls: string[], closing: Promise<void> = Promise.resolve()): RunHosts {
  return (): TerminalHosts => ({
    runOpened: async () => {},
    stepStarted: async () => {},
    runNamed: async (text) => {
      calls.push(`named ${text}`);
    },
    runClosed: async () => {
      calls.push('closed');
      await closing;
    },
  });
}

describe('host names wiring', { timeout: PROCESS_TEST_MS }, () => {
  it('host names wiring: nameShown passes the title to the hosts, and release runs runClosed', async () => {
    const calls: string[] = [];
    const control = openedControl({ hosts: recordingHosts(calls) });

    await control.machine.nameShown('ZZ-1 · fix login');
    await control.release();

    expect(calls).toContain('named ZZ-1 · fix login');
    expect(calls.filter((call) => call === 'closed')).toHaveLength(1);
    expect(calls.at(-1)).toBe('closed');
  });

  it('host names wiring: a hang-up runs runClosed through endChildren', async () => {
    const calls: string[] = [];
    let closeHeld = () => {};
    const closing = new Promise<void>((resolve) => {
      closeHeld = resolve;
    });
    const control = openedControl({ hosts: recordingHosts(calls, closing), stopped: () => calls.push('agents stopped') });

    const hungUp = control.hangUpChildren();
    for (let tries = 0; tries < 100 && !calls.includes('agents stopped'); tries += 1) await new Promise((next) => setImmediate(next));
    const whileClosing = [...calls];
    closeHeld();
    await hungUp;

    expect(whileClosing.filter((call) => !call.startsWith('named '))).toEqual(['closed', 'agents stopped']);
  });

  it('host names wiring: a failed rename ends no step of the run', async () => {
    const stand = hostStandIn(['hc', 'herdr-app'], 0, herdrAnswers('exit 3'));
    folders.push(stand.folder);
    const notices: string[] = [];
    const env = { PATH: stand.path, HC_TERMINAL_ID: 't7' };
    const control = openedControl({ hosts: (warn) => terminalHosts(env, { warn, renames: true }), notices });

    await control.machine.nameShown('ZZ-1 · fix login');
    await control.machine.stepShown(false, { specId: 'ZZ-1', actor: 'analyst', step: 'work' }, { specId: 'ZZ-1', actor: 'analyst', step: 'work', label: 'analyst' });
    await control.release();

    expect(notices).toEqual(['herdr-app not reached: exit 3']);
    expect(stand.calls()).toContain('hc label t7 spec=ZZ-1 actor=analyst step=work');
    expect(stand.calls().filter((call) => call.startsWith('hc run '))).toHaveLength(1);
  });

  it('host names wiring: only a run with its own view renames the hosts', async () => {
    const stand = hostStandIn(['herdr-app'], 0, herdrAnswers(':'));
    folders.push(stand.folder);
    const home = folder();
    standInUserFile(home);
    const cwd = join(home, 'repo');
    mkdirSync(cwd);
    const redactor = new SecretRedactor();
    const env = { HOME: home, PATH: stand.path, HC_TERMINAL_ID: 't7' };
    const terminals = [new LineChannel(new PassThrough(), new PassThrough(), redactor, false), new ViewChannel({ view: () => ({}) as never })];
    const renamed: string[][] = [];

    for (const terminal of terminals) {
      const wiring = await processWiring({ objects: standInObjects(), redactor, home, env, cwd, terminal });
      try {
        await wiring.hosts(() => {}).runNamed?.('ZZ-1');
        renamed.push(stand.calls().filter((call) => call.startsWith('herdr-app do ')));
      } finally {
        wiring.stores.close();
      }
    }

    expect(renamed).toEqual([[], ['herdr-app do pane.rename {"pane":"p7","name":"ZZ-1"}']]);
  });
});

describe('view roles wiring', { timeout: PROCESS_TEST_MS }, () => {
  it('view roles wiring: the run views name the critic of architect from the progress line that its run control writes', async () => {
    const shown: string[] = [];

    for (const texts of [FOLLOWED_RUN_TEXTS, ANSWERED_RUN_TEXTS]) {
      const screen = new ScreenStandIn();
      const view = terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor(), ...texts })({ answer: () => {}, idleLine: () => {} });
      const printer = new ProgressPrinter({ logPath: progressLogPath(folder(), 'ZZ-1'), print: showProgress(view), redactor: new SecretRedactor() });
      const control = openedControl({ hosts: recordingHosts([]), progress: printer });
      control.apply({ kind: 'entry-set', field: 'sessions', key: 'architect-critic', entry: { role: 'critic', noteActor: 'architect', sessionId: '' } });
      control.apply({ kind: 'fields-set', fields: { step: 'critique' } });

      control.sessionStarted('architect-critic', 's-1');
      await shows(screen, 'started');
      shown.push(screen.text());
      view.close();
      await control.release();
    }

    expect(shown.map((text) => text.includes('critic of architect started'))).toEqual([true, true]);
  });
});
