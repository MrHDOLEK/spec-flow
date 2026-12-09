import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { launchActor, launchParts } from './launch-run.fixture.ts';
import { ActorProcesses } from './index.ts';
import { LaunchLog, type StallTimer } from './index.ts';
import { FLOW_SERVER_NAME, launchLevelChanged } from '../../processes/spec-flow/values/index.ts';
import { type AgentProfile, BROWSER_SERVER_NAME, type MeterEvent, type ModeName, type TranscriptEvent } from '../../core/process-engine/values/index.ts';
import { transcriptEvents } from './index.ts';
import { callbackRun } from '../../processes/spec-flow/operators/callback-run.fixture.ts';
import { type PolicyPlace, policyPlace } from '../call-target-facts/call-policy.fixture.ts';
import { type HookedMode, hookedBox } from './hooked-claude.fixture.ts';
import { developerProfile, launchPolicy } from './launch-policy.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import type { PermissionMode } from '../../core/process-engine/rules/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import type { LaunchRun, LaunchStep } from './launch-run.fixture.ts';
import type { RunLaunchPolicy } from './launch-policy.fixture.ts';

const SOCKET = '/tmp/spec-run-agents/1-developer.sock';
const MINUTE_MS = 60_000;

type StandIn = {
  run: LaunchRun;
  lines: string[];
  agents: string[];
  step: LaunchStep;
  skillsFolder: string;
  entries: () => Record<string, unknown>[];
};

function seenBrowserCloses(policy: RunLaunchPolicy, closed: string[]): RunLaunchPolicy {
  const planner: RunLaunchPolicy['planner'] = {
    ...policy.planner,
    plan: (...input) => {
      const plan = policy.planner.plan(...input);
      if ('refused' in plan || plan.browser === undefined) return plan;
      const browser = plan.browser;
      const close = async () => {
        closed.push(browser.profileFolder);
        await browser.close();
      };
      return { ...plan, browser: { ...browser, close } };
    },
  };
  return { ...policy, planner };
}

function standIn(mode: HookedMode, policyOf: (place: PolicyPlace) => RunLaunchPolicy = (place) => launchPolicy(place)): StandIn {
  const box = hookedBox();
  const place = policyPlace();
  const callbacks = callbackRun('allow');
  const policy = policyOf(place);
  const agents: string[] = [];
  const state = mkdtempSync(join(tmpdir(), 'spec-run-hooked-state-'));
  const run: LaunchRun = {
    ...callbacks,
    specId: 'ZZ-1',
    answerPolicy: { traits: { reviewsAtEnd: false, opensPullRequest: false } },
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(state, 'launch.log'), new SecretRedactor()),
    redactor: new SecretRedactor(),
    env: { ...process.env, SPEC_VAULT_KEY: 'secret-value', SSH_AUTH_SOCK: '/owner/agent.sock', OWNER_ONLY_NAME: 'owner', STUB_LOG: box.log, STUB_MODE: mode },
    claudePath: box.claude,
    stallMinutes: 15,
    actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }),
    stallTimers: new Map<string, StallTimer>(),
    suspended: () => callbacks.first(),
    writing: (_actor, write) => write(async () => {}),
    wrote: () => {},
    policy,
    inbox: { take: () => [], delivered: async () => {} },
    taskMinutes: 60,
    observeStream: () => {},
    sshAgents: {
      start: async (owner, keyText) => {
        agents.push(`start ${owner} ${keyText.length > 0 ? 'key' : 'empty'}`);
        return SOCKET;
      },
      stop: async (owner) => {
        agents.push(`stop ${owner}`);
      },
    },
    sshKey: async () => 'stand-in key text',
    definition: specFlow,
    ...launchParts(() => run),
  };
  const step: LaunchStep = { owner: 'developer', noteActor: 'developer', role: 'slice', step: 'work', cwd: place.worktree, prompt: 'Build it.' };
  return { run, lines: callbacks.lines, agents, step, skillsFolder: policy.skillsFolder, entries: box.entries };
}

describe('callback launch', { timeout: PROCESS_TEST_MS }, () => {
  it('callback: miss: a tool result whose call the callback never saw fails the step and logs the miss', async () => {
    const stand = standIn('miss');
    const outcome = await launchActor(stand.run, stand.step);
    expect(outcome).toEqual({ kind: 'failed', sessionId: 'stub-session-hooked', reason: 'callback missed: Bash t1' });
    expect(stand.lines).toContain('developer: callback missed: Bash t1');
  }, PROCESS_TEST_MS);

  it('callback: miss: a tool call the callback saw ends the step as usual', async () => {
    const stand = standIn('hooked');
    const outcome = await launchActor(stand.run, stand.step);
    expect(outcome.kind).toBe('ended');
    const hook = stand.entries().find((entry) => 'hook' in entry)?.hook as { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
    expect(hook?.hookSpecificOutput?.permissionDecision).toBe('allow');
    expect(stand.lines.filter((line) => line.includes('callback missed'))).toEqual([]);
  }, PROCESS_TEST_MS);

  it('policy: a policy deny still denies in the auto and the boundary mode, while the launch hands Claude Code that mode', async () => {
    const modes: [ModeName, string[]][] = [
      ['auto', ['--permission-mode=auto']],
      ['boundary', ['--permission-mode=bypassPermissions', '--allow-dangerously-skip-permissions']],
    ];
    for (const [mode, argv] of modes) {
      const stand = standIn('hooked');
      Object.assign(stand.run, { permissionMode: () => mode, env: { ...stand.run.env, STUB_CALL: JSON.stringify({ command: 'git push --force origin main' }) } });
      const outcome = await launchActor(stand.run, stand.step);
      expect(outcome.kind).toBe('ended');
      const started = stand.entries().find((entry) => 'argv' in entry) as { argv: string[] };
      expect(started.argv).toEqual(expect.arrayContaining(argv));
      const hook = stand.entries().find((entry) => 'hook' in entry)?.hook as { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
      expect(hook?.hookSpecificOutput?.permissionDecision).toBe('deny');
    }
  }, PROCESS_TEST_MS);

  it('policy: a turn that asks for another launch level than the plan of its mode gives is refused before the start, and the plan closes', async () => {
    const closedBrowsers: string[] = [];
    const browserProfile = (): AgentProfile => ({ ...developerProfile(), toolServers: [BROWSER_SERVER_NAME], browser: { hosts: [] } });
    const stand = standIn('hooked', (place) => seenBrowserCloses(launchPolicy(place, browserProfile), closedBrowsers));

    const outcome = await launchActor(stand.run, stand.step, { launch: 'unchecked' });

    const reason = launchLevelChanged('unchecked', 'ask-each');
    expect(outcome).toEqual({ kind: 'failed', sessionId: '', reason });
    expect(stand.lines).toContain(`developer: run refused: launch: ${reason}`);
    expect(stand.entries().filter((entry) => 'argv' in entry)).toEqual([]);
    expect(stand.agents).toEqual(['start developer key', 'stop developer']);
    expect(closedBrowsers).toHaveLength(1);
  }, PROCESS_TEST_MS);

  it('policy: a mode switch while the ssh key is read leaves the launch at the level of its request', async () => {
    const stand = standIn('hooked');
    let mode: ModeName = 'auto';
    Object.assign(stand.run, {
      permissionMode: () => mode,
      sshKey: async () => {
        mode = 'boundary';
        return 'stand-in key text';
      },
    });

    const outcome = await launchActor(stand.run, stand.step);

    expect(outcome.kind).toBe('ended');
    const started = stand.entries().find((entry) => 'argv' in entry) as { argv: string[] };
    expect(started.argv).toEqual(expect.arrayContaining(['--permission-mode=auto']));
    expect(started.argv).not.toContain('--allow-dangerously-skip-permissions');
  }, PROCESS_TEST_MS);

  it("policy: a mode that only the run's definition copy lists sets the launch level and decides the call", async () => {
    const noShell: PermissionMode = {
      name: 'no-shell',
      rank: 1,
      launch: 'judged',
      userLayerOnly: false,
      narrow: (call, verdict) => (call.kind === 'shell' ? { kind: 'refuse', reason: 'the no-shell mode runs no command' } : verdict),
      refusal: () => undefined,
      describe: () => ({ title: 'no-shell', lines: ['every shell call is refused'], parts: [] }),
    };
    const stand = standIn('hooked');
    Object.assign(stand.run, { permissionMode: () => noShell.name, definition: { ...specFlow, permissions: [...specFlow.permissions, noShell] } });

    const outcome = await launchActor(stand.run, stand.step);

    expect(outcome.kind).toBe('ended');
    const started = stand.entries().find((entry) => 'argv' in entry) as { argv: string[] };
    expect(started.argv).toEqual(expect.arrayContaining(['--permission-mode=auto']));
    const hook = stand.entries().find((entry) => 'hook' in entry)?.hook as { hookSpecificOutput?: { permissionDecisionReason?: string } } | undefined;
    expect(hook?.hookSpecificOutput?.permissionDecisionReason).toBe('The engine refused this call: the no-shell mode runs no command.');
  }, PROCESS_TEST_MS);

  it('profile: the launch sends the profile options and hooks, the environment list only, and the actor ssh agent socket', async () => {
    const stand = standIn('hooked');
    await launchActor(stand.run, stand.step);
    const entries = stand.entries();
    const started = entries.find((entry) => 'env' in entry) as { env: string[]; socket: string | null; argv: string[] };
    expect(started.socket).toBe(SOCKET);
    expect(started.env).not.toContain('SPEC_VAULT_KEY');
    expect(started.env).not.toContain('OWNER_ONLY_NAME');
    expect(started.env).toEqual(expect.arrayContaining(['PATH', 'HOME', 'SPEC_RUN_ACTOR', 'SSH_AUTH_SOCK']));
    const initialize = (entries.find((entry) => 'initialize' in entry) as { initialize: { hooks: string[] } }).initialize;
    expect(initialize.hooks).toEqual(expect.arrayContaining(['PreToolUse', 'PreSkillShellCommand', 'PostToolUse', 'Stop']));
    expect(started.argv).toEqual(expect.arrayContaining(['--permission-mode=default', '--strict-mcp-config', '--setting-sources=user,project,local']));
    const managed = JSON.parse(started.argv[started.argv.indexOf('--managed-settings') + 1] ?? '{}') as { permissions?: { deny?: string[] } };
    expect(managed.permissions?.deny).toEqual(expect.arrayContaining(developerProfile().deny));
    expect(stand.agents).toEqual(['start developer key', 'stop developer']);
  }, PROCESS_TEST_MS);

  it('stall: a launch with a background task open stops at the task limit, not the stall limit', async () => {
    const stand = standIn('task-open');
    const taskLimitMs = 300;
    const stallLimitMs = 30_000;
    let taskOpenAt = 0;
    const run: LaunchRun = {
      ...stand.run,
      stallMinutes: stallLimitMs / MINUTE_MS,
      taskMinutes: taskLimitMs / MINUTE_MS,
      observeStream: (_owner, event) => {
        if (event.type === 'system' && event.subtype === 'background_tasks_changed') taskOpenAt = Date.now();
      },
    };
    const outcome = await launchActor(run, stand.step);
    const waited = Date.now() - taskOpenAt;
    expect(outcome).toMatchObject({ kind: 'suspended', suspension: { stop: 'stalled', detail: 'none, with a background task open' } });
    expect(taskOpenAt).toBeGreaterThan(0);
    expect(waited).toBeGreaterThanOrEqual(taskLimitMs - 20);
    expect(waited).toBeLessThan(stallLimitMs);
  }, PROCESS_TEST_MS);

  it("sandbox: the launch answers the sandbox's network asks from the profile's domains", async () => {
    const stand = standIn('network');
    const outcome = await launchActor(stand.run, stand.step);
    expect(outcome.kind).toBe('ended');
    const answers = stand
      .entries()
      .filter((entry) => 'network' in entry)
      .map((entry) => `${String(entry.network)} ${String((entry.answer as { behavior?: string }).behavior)}`);
    expect(answers).toEqual(['registry.npmjs.org allow', 'github.com deny']);
    expect(stand.lines.filter((line) => line.includes('permission asked'))).toEqual([]);
  }, PROCESS_TEST_MS);

  it("prompt: the launch sends the run's own system prompt with the profile's brief, references and languages", async () => {
    const stand = standIn('hooked');
    await launchActor(stand.run, stand.step);
    const initialize = (stand.entries().find((entry) => 'initialize' in entry) as { initialize: { systemPrompt: string[] | null } }).initialize;
    const prompt = (initialize.systemPrompt ?? []).join('\n');
    expect(prompt).toContain("# The run's base prompt");
    expect(prompt).toContain('# Your brief: developer');
    expect(prompt).toContain('# Reference: prompts/references/shell.md');
    expect(prompt).toContain('`ownerText`');
  }, PROCESS_TEST_MS);

  it("skills: the tool's skills folder reaches the CLI as an added directory that no actor may write", async () => {
    const stand = standIn('hooked');
    await launchActor(stand.run, stand.step);
    const started = stand.entries().find((entry) => 'argv' in entry) as { argv: string[] };
    expect(started.argv).toContain(`--add-dir=${stand.skillsFolder}`);
    const managed = JSON.parse(started.argv[started.argv.indexOf('--managed-settings') + 1] ?? '{}') as { permissions?: { deny?: string[] } };
    expect(managed.permissions?.deny).toEqual(expect.arrayContaining([`Write(/${stand.skillsFolder})`, `Edit(/${stand.skillsFolder}/**)`]));
  }, PROCESS_TEST_MS);

  it('stream: with partial messages on, text deltas reach the transcript, and the meter, the callbacks, the servers and the launch log ignore them', async () => {
    const stand = standIn('streamed');
    const shown: TranscriptEvent[] = [];
    const meters: MeterEvent[] = [];
    const run: LaunchRun = {
      ...stand.run,
      contextLimit: { limitTokens: 500_000, windowTokens: 200_000, graceCalls: 3, windows: () => ({ window: () => undefined, record: () => {} }) },
      observeMeter: (event) => meters.push(event),
      observeStream: (owner, event) => shown.push(...transcriptEvents(owner, event, new SecretRedactor())),
    };
    const outcome = await launchActor(run, stand.step);
    expect(outcome).toMatchObject({ kind: 'ended', text: 'done' });
    const started = stand.entries().find((entry) => 'argv' in entry) as { argv: string[] };
    expect(started.argv).toContain('--include-partial-messages');
    expect(shown).toEqual([
      { kind: 'tool-call', agentKey: 'developer', id: 't1', name: 'Bash', shortForm: 'ls' },
      { kind: 'tool-result', agentKey: 'developer', id: 't1', ok: true, shortForm: 'file' },
      { kind: 'text-delta', agentKey: 'developer', delta: 'do' },
      { kind: 'text-delta', agentKey: 'developer', delta: 'ne' },
      { kind: 'text', agentKey: 'developer', text: 'done' },
    ]);
    expect(meters.length).toBeGreaterThan(0);
    expect(meters.every((event) => event.usedTokens === 1)).toBe(true);
    expect(stand.lines).toEqual([]);
    const log = readFileSync(stand.run.launchLog.path, 'utf8').trim().split('\n');
    expect(log.map((line) => line.split(' ')[1])).toEqual(['launch', 'end']);
  }, PROCESS_TEST_MS);

  it('progress: the launch hands each line of the stream to the run', async () => {
    const stand = standIn('hooked');
    const streamed: string[] = [];
    const run: LaunchRun = { ...stand.run, observeStream: (owner, event) => streamed.push(`${owner} ${event.type}`) };
    await launchActor(run, stand.step);
    expect(streamed).toEqual(expect.arrayContaining(['developer system', 'developer assistant', 'developer result']));
  }, PROCESS_TEST_MS);
});
