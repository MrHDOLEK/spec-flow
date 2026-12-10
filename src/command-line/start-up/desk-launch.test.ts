import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { INSTALL_ROOT } from '#lib/install-root';
import type { AgentOperation } from '#engine/api';
import type { AgentRunner } from '#engine/io';
import type { ShownPermission } from '#engine/values';
import { DESK_OPERATION_NAMES, FLOW_SERVER_NAME, HOST_AS_ROOT } from '#processes/spec-flow/values';
import type { DeskParts } from '#processes/spec-flow/api';
import { loadConfiguration } from '#adapters/settings-files';
import { progressLogPath } from '#adapters/progress-log-file';
import { processObjects } from './process-objects.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { listedAccess } from './access-list.root.ts';
import { specFlow } from '#processes/spec-flow/dsl';
import { DESK_MODE, deskParts } from './desk-launch.ts';
import type { DeskLaunchRun } from './desk-launch-run.ts';
import type { LocalRunControl } from './local-run-machine.ts';
import { localRunWiring } from './local-run-wiring.ts';
import { processWiring } from './process-wiring.root.ts';
import { runLaunchPolicy } from './run-launch-policy.ts';
import { RunPrinters } from './run-printers.ts';
import type { TurnLaunch, TurnRunners } from './turn-runners.ts';

type StreamEvent = import('#adapters/coding-agent').StreamEvent;
import { wiringAdapters } from './wiring-adapters.ts';

const ADAPTERS = await wiringAdapters();
const SPEC = 'ZZ-4';
const CLI_PATH = '/stand-in/bin/claude';
const DESK = { on: true, runner: 'claude-code', account: 'default', model: 'claude-opus-5-5', effort: 'medium', stallMinutes: 3, turnsPerRun: 50 } as const;
const HOST_LINE = 'sandbox: host (the machine setting sandbox.kind)';
const HOST_TEXT = 'sandbox:\n  kind: host\n';
const MISSING_ACCOUNT = 'nobody-has-this-account';
const PERMISSION: ShownPermission = { tool: 'Bash', inputText: 'ls', inputHash: 'h1', title: 'Bash' };

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type DeskScene = { root: string; home: string; repo: string; launches: TurnLaunch[]; removed: string[]; printed: string[]; served: string[][]; costed: StreamEvent[]; printers: RunPrinters; parts: DeskParts };

type OpenedDesk = Awaited<ReturnType<DeskParts['open']>>;

const OPERATIONS: readonly AgentOperation[] = DESK_OPERATION_NAMES.map((name) => ({ name, description: name, inputSchema: {}, call: async () => name }));

function scratchRoot(): { root: string; home: string; repo: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-desk-')));
  folders.push(root);
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  for (const folder of [join(home, '.config', 'spec-run'), repo]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n${standInMachineText(home)}`);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  return { root, home, repo };
}

function deskConfiguration(home: string, repo: string, userText: string, account: string = DESK.account) {
  const loaded = loadConfiguration({ home, cwd: repo, env: {} }, { userText: `notes:\n  backend: folder\n  folder: ${join(home, 'notes')}\n${standInMachineText(home)}${userText}` });
  return { configuration: { ...loaded.configuration, desk: { ...DESK, account } }, origins: loaded.origins };
}

function deskScene(options: { userText?: string; env?: NodeJS.ProcessEnv; account?: string } = {}): DeskScene {
  const { root, home, repo } = scratchRoot();
  const { configuration } = deskConfiguration(home, repo, options.userText ?? '', options.account);
  const env = { HOME: home, ...options.env };
  const removed: string[] = [];
  const launches: TurnLaunch[] = [];
  const printed: string[] = [];
  const served: string[][] = [];
  const costed: StreamEvent[] = [];
  const printers = new RunPrinters();
  const runner: AgentRunner = {
    abilities: { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: false, writesFiles: false, judgesCalls: false, loadsSkills: false },
    start: () => Promise.reject(new Error('the stand-in runner starts no turn')),
  };
  const runners: TurnRunners = (launch) => {
    launches.push(launch);
    return runner;
  };
  const run = runLaunchPolicy({ configuration, env, home, repository: INSTALL_ROOT, tmpRoot: join(root, 'tmp') }, ADAPTERS);
  const policy = { ...run, removeTmp: (specId: string) => removed.push(specId) };
  const parts = deskParts({
    specId: SPEC,
    operations: OPERATIONS,
    configuration,
    policy,
    env,
    cwd: repo,
    claudePath: CLI_PATH,
    stateFolder: join(root, 'state'),
    accounts: ADAPTERS.agentAccounts.claudeAccounts(configuration.accounts, { home, defaultHome: policy.claudeHome }),
    mastraAgent: {},
    printers,
    machine: { contextLimit: undefined, observation: undefined, costed: (event) => costed.push(event) },
    redactor: new SecretRedactor(),
    adapters: {
      ...ADAPTERS,
      codingAgent: {
        ...ADAPTERS.codingAgent,
        sdkToolServer: (name, operations) => {
          served.push([name, ...operations.map((operation) => operation.name)]);
          return ADAPTERS.codingAgent.sdkToolServer(name, operations);
        },
      },
    },
    runners,
  });
  return { root, home, repo, launches, removed, printed, served, costed, printers, parts };
}

async function openedRun(scene: DeskScene): Promise<{ desk: OpenedDesk; run: DeskLaunchRun }> {
  const desk = await scene.parts.open((line) => scene.printed.push(line));
  const launch = scene.launches[0];
  if (launch === undefined) throw new Error('the desk launched no runner');
  return { desk, run: launch.run as DeskLaunchRun };
}

function logLines(home: string): string[] {
  const path = progressLogPath(join(home, '.local', 'state', 'spec-run'), SPEC);
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
}

describe('desk launch', { timeout: PROCESS_TEST_MS }, () => {
  it("desk launch: the desk runs the run's CLI path, on a profile with the machine sandbox.kind that serves only the desk's operations", async () => {
    const scene = deskScene({ userText: HOST_TEXT });

    const { desk, run } = await openedRun(scene);
    run.actorServer();

    expect(run.claudePath).toBe(CLI_PATH);
    expect(scene.served).toEqual([[FLOW_SERVER_NAME, ...DESK_OPERATION_NAMES]]);
    expect(desk.profile).toMatchObject({ name: 'desk', runner: 'claude-code', model: 'claude-opus-5-5', tools: [], toolServers: [FLOW_SERVER_NAME] });
    expect(desk.profile.sandbox).toMatchObject({ kind: 'host', kindFrom: 'machine', machineKind: 'host' });
    expect({ cwd: desk.cwd, stallMinutes: desk.stallMinutes, turnsPerRun: desk.turnsPerRun }).toEqual({ cwd: scene.repo, stallMinutes: 3, turnsPerRun: 50 });
  });

  it('desk launch: the opened desk carries the launch level that the plan of the desk mode gives', async () => {
    const scene = deskScene();

    const { desk } = await openedRun(scene);

    expect(desk.launch).toBe(specFlow.permissions.find((mode) => mode.name === DESK_MODE)?.launch);
  });

  it('desk launch: under the sandbox kind host the desk does not open under sudo', async () => {
    const scene = deskScene({ userText: HOST_TEXT, env: { SUDO_USER: 'owner' } });

    const opened = scene.parts.open(() => {}).then(
      () => 'opened',
      (error: Error) => error.message,
    );

    expect(await opened).toBe(HOST_AS_ROOT);
    expect(scene.launches).toEqual([]);
  });

  it('desk launch: an unknown account refuses before the plan check, with the text of the account', async () => {
    const scene = deskScene({ userText: HOST_TEXT, env: { SUDO_USER: 'owner' }, account: MISSING_ACCOUNT });

    const opened = scene.parts.open(() => {}).then(
      () => 'opened',
      (error: Error) => error.message,
    );

    expect(await opened).toMatch(new RegExp(`account ${MISSING_ACCOUNT}`));
    expect(scene.launches).toEqual([]);
  });

  it('desk launch: a permission question of the desk is denied, and the owner is asked nothing', async () => {
    const scene = deskScene();
    const { run } = await openedRun(scene);

    const outcome = await run.queue.askPermission({ owner: 'desk', sessionId: 's-1' }, PERMISSION);

    expect(outcome).toEqual({ kind: 'deny' });
    expect(scene.printed).toEqual([]);
  });

  it("desk launch: release ends the desk's own launch and keeps the run's ssh agents and tmp folder", async () => {
    const scene = deskScene();
    const { desk, run } = await openedRun(scene);

    await desk.release();

    expect(scene.removed).toEqual([]);
    expect(await run.sshKey().then(
      () => 'key',
      () => 'no key',
    )).toBe('no key');
  });

  it('desk launch: the host line is printed once through the run channel and logged once, with no progress event', async () => {
    const scene = deskScene({ userText: HOST_TEXT });
    const printer = new ADAPTERS.progressLogFile.ProgressPrinter({ logPath: progressLogPath(join(scene.home, '.local', 'state', 'spec-run'), SPEC), print: (line) => scene.printed.push(`progress ${line}`), redactor: new SecretRedactor() });
    scene.printers.kept(SPEC, printer);
    const { run } = await openedRun(scene);

    await run.noteLog('desk', HOST_LINE);
    await run.noteLog('desk', HOST_LINE);

    expect(scene.printed).toEqual([`desk: ${HOST_LINE}`]);
    expect(logLines(scene.home).map((line) => line.replace(/^\S+ \S+ /, ''))).toEqual([`desk -: log: ${HOST_LINE}`]);
  });

  it("desk launch: the desk logs the context and the cost of each of its turns as desk lines, and passes the cost to the run's estimate", async () => {
    const scene = deskScene();
    const printer = new ADAPTERS.progressLogFile.ProgressPrinter({ logPath: progressLogPath(join(scene.home, '.local', 'state', 'spec-run'), SPEC), print: (line) => scene.printed.push(`progress ${line}`), redactor: new SecretRedactor() });
    scene.printers.kept(SPEC, printer);
    const { run } = await openedRun(scene);
    const result: StreamEvent = { type: 'result', total_cost_usd: 0.12, result: 'the desk read your line' };

    run.observeMeter({ at: new Date(), agentKey: 'desk', stage: 'desk', usedTokens: 1200, limitTokens: 160000, windowTokens: 200000, atLimit: false });
    run.observeStream('desk', { type: 'assistant' });
    run.observeStream('desk', result);

    expect(logLines(scene.home).map((line) => line.replace(/^\S+ \S+ /, ''))).toEqual(['desk -: log: context: 1200 of 160000 tokens', 'desk -: log: ended: cost $0.12']);
    expect({ costed: scene.costed, printed: scene.printed }).toEqual({ costed: [{ type: 'assistant' }, result], printed: [] });
  });

  it('desk launch: a stop of one desk turn stays inside the desk, and the next launch starts with no suspension', async () => {
    const scene = deskScene();
    const { run } = await openedRun(scene);
    await run.suspend('desk', { stop: 'stalled', detail: 'no tool call for 3 minutes' });
    const held = run.suspended();

    run.actorServer();

    expect(held).toEqual({ stop: 'stalled', detail: 'no tool call for 3 minutes' });
    expect(run.suspended()).toBeUndefined();
  });

  it('desk launch: the local run wiring passes LocalWiring.desk on to the run', async () => {
    const { home, repo } = scratchRoot();
    const wiring = await processWiring({ objects: processObjects(), redactor: new SecretRedactor(), home, env: { HOME: home }, cwd: repo, print: () => {} });
    const parts: DeskParts = { open: () => Promise.reject(new Error('not opened')) };
    const asked: string[] = [];
    const control = { specId: SPEC } as LocalRunControl;

    const passed = localRunWiring({ ...wiring, desk: (seen) => {
        asked.push(seen.specId);
        return parts;
      },
    }).desk?.(control, OPERATIONS);

    expect(passed).toBe(parts);
    expect(asked).toEqual([SPEC]);
  });

  it("desk launch: spec-run access desk lists the desk with its sandbox kind, the kind's origin and the desk's operations", async () => {
    const { home, repo } = scratchRoot();
    const { configuration, origins } = deskConfiguration(home, repo, HOST_TEXT);

    const listed = await listedAccess({ env: { HOME: home }, cwd: repo, configuration, origins }, 'desk');

    expect(listed).toMatchObject({ actor: 'desk', runner: 'claude-code', account: 'default', model: 'claude-opus-5-5', sandbox: 'host', tools: [] });
    expect(listed.sandboxOrigin).toMatch(/^the machine setting sandbox\.kind/);
    expect(listed.servers).toEqual([{ name: FLOW_SERVER_NAME, kind: 'in process', tools: [...DESK_OPERATION_NAMES] }]);
    expect(listed).not.toHaveProperty('refused');
  });
});
