import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { policyPlace } from '../actor-callbacks/callback-run.fixture.ts';
import { developerProfile, launchPolicy } from '../actor-callbacks/launch-policy.fixture.ts';
import { hangupHandler } from '../owner-prompts/hangup.ts';
import { PromptQueue, type OwnerTerminal } from '../owner-prompts/prompt-queue.ts';
import { suspendLine, type Suspension } from '../run-stops/named-stops.ts';
import { actorEnvironment } from './actor-environment.ts';
import { FLOW_SERVER_NAME } from '../flow-contracts/actor-server.ts';
import { BROWSER_SERVER_NAME } from '../flow-contracts/browser-server.ts';
import { actorModel, actorSdkOptions, BUILDERS_REFUSED, launchActor, type ActorStep, type LaunchRun } from './actor-launch.ts';
import type { ActorProfile } from '../flow-contracts/actor-profile.ts';
import type { Effort } from '../flow-contracts/actor-runner.ts';
import { ActorProcesses } from './actor-processes.ts';
import { inputHash } from '../actor-callbacks/owner-permission.ts';
import { permissionGate } from './permission-gate.ts';
import { LaunchLog, StallTimer, usageLimitSuspension } from './step-watch.ts';
import type { StreamEvent } from '../actor-stream/actor-stream.ts';
import { stubBox } from './stub-claude.fixture.ts';
import { claudeHome } from '../actor-profiles/claude-home.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../secret-redaction/secret-redaction.ts';
import { standInModel } from '../mastra-agent-runner/stand-in-model.fixture.ts';
import { Mastra } from '@mastra/core';
import { type AnyExportedSpan, SpanType, TracingEventType } from '@mastra/core/observability';
import { Observability } from '@mastra/observability';
import { CONTEXT_ATTRIBUTES, SpanMeter } from '../run-telemetry/span-meter.ts';
import type { RunObservation } from './actor-launch.ts';

function linkedRoot(): string {
  const link = join(mkdtempSync(join(tmpdir(), 'spec-run-link-')), 'linked');
  symlinkSync(mkdtempSync(join(tmpdir(), 'spec-run-real-')), link);
  return link;
}

function answering(answer: 'allow' | 'deny' | 'never', present = true): OwnerTerminal {
  return {
    present,
    close: () => {},
    choose: () => new Promise(() => {}),
    allowOrDeny: (_permission, _minutes, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        if (answer !== 'never') resolve(answer);
      }),
  };
}

type FakeRun = LaunchRun & { lines: string[]; sessions: string[]; grants: Set<string>; first: Suspension | undefined };

function fakeRun(claude: string, terminal: OwnerTerminal, extraEnv: Record<string, string> = {}): FakeRun {
  const state = mkdtempSync(join(tmpdir(), 'spec-run-launch-'));
  const lines: string[] = [];
  const sessions: string[] = [];
  const grants = new Set<string>();
  const timers = new Map<string, StallTimer>();
  let first: Suspension | undefined;
  const queue = new PromptQueue({
    terminal,
    permissionMinutes: 10,
    onWait: (prompt) => timers.get(prompt.owner)?.pause(),
    onAnswer: (prompt) => timers.get(prompt.owner)?.resume(),
  });
  const run: FakeRun = {
    specId: 'ZZ-1',
    auto: false,
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(state, 'launch.log'), new SecretRedactor()),
    redactor: new SecretRedactor(),
    env: { ...process.env, SPEC_VAULT_KEY: 'secret-value', SPEC_RUN_CLAUDE_HOME: '/Users/someone/.claude-mastra', ...extraEnv },
    claudePath: claude,
    stallMinutes: 15,
    actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }),
    stallTimers: timers,
    policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), credentials: {} })),
    inbox: { take: () => [], delivered: async () => {} },
    taskMinutes: 60,
    sshAgents: { start: async () => '', stop: async () => {} },
    sshKey: async () => '',
    observeStream: () => {},
    queue,
    lines,
    sessions,
    grants,
    get first() {
      return first;
    },
    suspended: () => first,
    async suspend(noteActor, suspension) {
      if (first) return;
      first = suspension;
      lines.push(`${noteActor}: ${suspendLine(suspension)}`);
    },
    async noteLog(noteActor, line) {
      lines.push(`${noteActor}: ${line}`);
    },
    takeGrant(sessionId, hash) {
      return grants.delete(`${sessionId} ${hash}`);
    },
    askOwner: async () => ({ kind: 'refused', reply: 'no questions here' }),
    stopRequested: async () => 'stopped',
    writing: (_actor, write) => write(async () => {}),
    wrote: () => {},
    sessionStarted: (owner, sessionId) => {
      sessions.push(`${owner} ${sessionId}`);
    },
  };
  return run;
}

function step(cwd: string, resumeSession?: string): ActorStep {
  const base = { owner: 'developer', noteActor: 'developer', role: 'actor' as const, step: 'work', cwd, prompt: 'Build it.' };
  return resumeSession ? { ...base, resumeSession } : base;
}

function launchLines(run: FakeRun): string[] {
  return readFileSync(run.launchLog.path, 'utf8').trimEnd().split('\n');
}

function callOptions(title?: string) {
  return { signal: new AbortController().signal, toolUseID: 'tool-1', requestId: 'request-1', ...(title ? { title } : {}) };
}

function ownGroup(): string {
  return execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim();
}

function groupGone(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return false;
  } catch {
    return true;
  }
}

function processGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
}

function spawnGroupStub(processes: ActorProcesses, claude: string, log: string, env: Record<string, string | undefined>) {
  return processes.spawn(
    { command: claude, args: ['--output-format', 'stream-json'], env: { ...env, STUB_LOG: log }, signal: new AbortController().signal },
    () => {},
  );
}

type MeteredObservation = { observation: RunObservation; modelContext(): Promise<unknown[]>; close(): Promise<void> };

function meteredObservation(owner: string): MeteredObservation {
  const meter = new SpanMeter();
  const ended: AnyExportedSpan[] = [];
  const capture = {
    name: 'span-capture',
    exportTracingEvent: async (event: { type: string; exportedSpan: AnyExportedSpan }) => {
      if (event.type === TracingEventType.SPAN_ENDED) ended.push(event.exportedSpan);
    },
    flush: async () => {},
    shutdown: async () => {},
  };
  const mastra = new Mastra({
    logger: false,
    observability: new Observability({ configs: { local: { serviceName: 'spec-run-launch-test', exporters: [capture], spanOutputProcessors: [meter] } } }),
  });
  const reading = (specId: string, usedTokens: number) => ({ at: new Date(), specId, owner, actor: owner, usedTokens, limitTokens: 500_000, windowTokens: 200_000, atLimit: false });
  meter.record(reading('ZZ-1', 111_111));
  meter.record(reading('ZZ-2', 222_222));
  const step = mastra.observability.getDefaultInstance()?.startSpan({ type: SpanType.GENERIC, name: 'step' });
  return {
    observation: { mastra, tracingContext: { currentSpan: step } },
    modelContext: async () => {
      step?.end();
      await mastra.observability.getDefaultInstance()?.flush();
      return ended.filter((span) => span.type === SpanType.MODEL_GENERATION).map((span) => (span.attributes as Record<string, unknown> | undefined)?.[CONTEXT_ATTRIBUTES.used]);
    },
    close: () => mastra.shutdown(),
  };
}

describe('launch', { timeout: PROCESS_TEST_MS }, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("telemetry: a Claude actor's model span carries the context reading of its own spec", async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    const metered = meteredObservation('developer');
    Object.assign(run, { observation: metered.observation });
    try {
      await launchActor(run, step(box.folder));
      expect(await metered.modelContext()).toEqual([111_111]);
    } finally {
      await metered.close();
    }
  });

  it('launch: each child has its own process group', async () => {
    const box = stubBox('group');
    const processes = new ActorProcesses();
    spawnGroupStub(processes, box.claude, box.log, process.env);
    spawnGroupStub(processes, box.claude, box.log, process.env);
    await until(() => (box.text().match(/grandchild=/g) ?? []).length === 2);
    const groups = [...box.text().matchAll(/pid=(\d+) pgid=(\d+)/g)].map((match) => [match[1], match[2]]);
    expect(groups).toHaveLength(2);
    for (const [pid, pgid] of groups) {
      expect(pgid).toBe(pid);
      expect(pgid).not.toBe(ownGroup());
    }
    await processes.endAll(2000);
  });

  it('launch: a hangup ends every child and leaves none', async () => {
    const box = stubBox('group');
    const processes = new ActorProcesses();
    spawnGroupStub(processes, box.claude, box.log, process.env);
    spawnGroupStub(processes, box.claude, box.log, process.env);
    await until(() => (box.text().match(/grandchild=/g) ?? []).length === 2);
    const pids = processes.children().map((child) => child.pid);
    const grandchildren = [...box.text().matchAll(/grandchild=(\d+)/g)].map((match) => Number(match[1]));
    const exits: number[] = [];
    await hangupHandler({
      queue: new PromptQueue({ terminal: answering('never'), permissionMinutes: 10 }),
      endChildren: async () => {
        await processes.endAll(3000);
      },
      writeSuspend: async () => {},
      writeInterrupted: async () => {},
      exit: (code) => exits.push(code),
    })('SIGHUP');
    await until(() => pids.every(groupGone) && grandchildren.every(processGone));
    expect(pids.every(groupGone)).toBe(true);
    expect(grandchildren.every(processGone)).toBe(true);
    expect(processes.children()).toEqual([]);
    expect(exits).toEqual([1]);
  });

  it('launch: no actor gets the vault key', async () => {
    const box = stubBox('group');
    const processes = new ActorProcesses();
    const base = { ...process.env, SPEC_VAULT_KEY: 'secret-value', SPEC_RUN_CLAUDE_HOME: '/Users/someone/.claude-mastra' };
    spawnGroupStub(processes, box.claude, box.log, actorEnvironment(base, 'ZZ-1', { claudeHome: '/Users/someone/.claude-mastra' }));
    spawnGroupStub(processes, box.claude, box.log, base);
    await until(() => (box.text().match(/grandchild=/g) ?? []).length === 2);
    await processes.endAll(2000);
    const text = box.text();
    expect(text).not.toContain('SPEC_VAULT_KEY');
    expect(text).not.toContain('secret-value');
    expect(text).toContain('SPEC_RUN_ACTOR=ZZ-1');
    expect(text).toContain('CLAUDE_CONFIG_DIR=/Users/someone/.claude-mastra');
  });

  it("launch: no actor gets the owner's SSH agent socket, with a profile or without one", () => {
    const base = { PATH: '/usr/bin', SSH_AUTH_SOCK: '/owner/agent.sock' };
    expect(actorEnvironment(base, 'ZZ-1').SSH_AUTH_SOCK).toBeUndefined();
    expect(actorEnvironment(base, 'ZZ-1', { names: ['PATH', 'SSH_AUTH_SOCK'] }).SSH_AUTH_SOCK).toBeUndefined();
    expect(actorEnvironment(base, 'ZZ-1', { sshAgentSocket: '/state/ZZ-1-developer.sock' }).SSH_AUTH_SOCK).toBe('/state/ZZ-1-developer.sock');
  });

  it('launch: the options pass the installed CLI, hooks off, default mode and no bypass', () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('allow'));
    const options = actorSdkOptions(run, step('/tmp', 'session-7'), {});
    expect(options.pathToClaudeCodeExecutable).toBe('/Users/someone/.local/bin/claude');
    expect(options.settings).toEqual({ disableAllHooks: true });
    expect(options.permissionMode).toBe('default');
    expect(options.resume).toBe('session-7');
    expect(options.env?.SPEC_VAULT_KEY).toBeUndefined();
    expect(options.env?.SPEC_RUN_ACTOR).toBe('ZZ-1');
    expect(options.env?.CLAUDE_CONFIG_DIR).toBe(run.policy.claudeHome);
    expect(JSON.stringify(options)).not.toMatch(/bypassPermissions|allowDangerouslySkipPermissions|updatedPermissions/);
    const auto = actorSdkOptions({ ...run, permissionMode: () => 'auto' }, step('/tmp'), {});
    expect(auto.permissionMode).toBe('auto');
    expect(JSON.stringify(auto)).not.toMatch(/bypassPermissions|allowDangerouslySkipPermissions|updatedPermissions/);
    const boundary = actorSdkOptions({ ...run, permissionMode: () => 'boundary' }, step('/tmp'), {});
    expect([boundary.permissionMode, boundary.allowDangerouslySkipPermissions]).toEqual(['bypassPermissions', true]);
  });

  it('launch: model from the profile', async () => {
    const chosen = (model?: string, effort?: Effort): ActorProfile => ({ ...developerProfile(), credentials: {}, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
    const bare: ActorProfile = { ...chosen(), model: undefined, effort: undefined };
    const picked = (profile: ActorProfile, owner: string, noteActor: string, role: ActorStep['role']) => {
      const options = actorModel(profile, { noteActor, role });
      return `${owner}: ${options.model ?? 'default'} ${options.effort ?? 'default'}`;
    };
    expect([
      picked(chosen('sonnet', 'medium'), 'analyst', 'analyst', 'actor'),
      picked(bare, 'architect', 'architect', 'actor'),
      picked(chosen('haiku', 'low'), 'architect-critic', 'architect', 'critic'),
      picked(chosen('haiku', 'low'), 'developer-critic', 'developer', 'critic'),
      picked(bare, 'qa-critic', 'qa', 'critic'),
    ]).toEqual(['analyst: sonnet medium', 'architect: default default', 'architect-critic: haiku low', 'developer-critic: opus high', 'qa-critic: opus high']);
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    Object.assign(run, { policy: launchPolicy(policyPlace(), () => chosen('sonnet', 'low')) });
    await launchActor(run, step(box.folder));
    expect(box.entries()[0]?.argv).toEqual(expect.arrayContaining(['--model=sonnet', '--effort=low']));
  });

  it('launch: the flow tools are allowed by rule, so a flow call never reaches the permission gate', async () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('allow'));
    expect(actorSdkOptions(run, step('/tmp'), {}).allowedTools).toEqual(['mcp__spec-run__*']);
    const box = stubBox('protocol');
    const stubbed = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    await launchActor(stubbed, step(box.folder));
    const argv = (box.entries()[0]?.argv ?? []) as string[];
    expect(argv).toEqual(expect.arrayContaining(['--model=opus', '--effort=high']));
    expect(argv.find((word) => word.startsWith('--allowedTools='))?.split('=')[1]?.split(',')).toContain('mcp__spec-run__*');
  });

  it('launch: an actor gets only the run\'s in-process flow server, with strictMcpConfig', async () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('allow'));
    expect(actorSdkOptions(run, step('/tmp'), {}).strictMcpConfig).toBe(true);
    const box = stubBox('protocol');
    const stubbed = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    await launchActor(stubbed, step(box.folder));
    const argv = (box.entries()[0]?.argv ?? []) as string[];
    expect(argv).toContain('--strict-mcp-config');
    expect(argv.some((word) => word.startsWith('--mcp-config'))).toBe(false);
    expect(box.entries().find((entry) => 'sdkMcpServers' in entry)?.sdkMcpServers).toEqual([FLOW_SERVER_NAME]);
  });

  it('launch: an allowed and a denied call are logged with the input hash, and allow returns no new rules', async () => {
    const input = { command: 'git tag zz-built' };
    const hash = inputHash(input);
    const allowRun = fakeRun('/bin/false', answering('allow'));
    const allowed = await permissionGate({ run: allowRun, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1' })(
      'Bash',
      input,
      callOptions('Claude wants to run git tag zz-built'),
    );
    expect(allowed).toEqual({ behavior: 'allow', updatedInput: input });
    expect(allowRun.lines).toEqual([
      `developer: permission asked: Bash: git tag zz-built (input ${hash}, session s-1)`,
      `developer: owner allowed ${hash}`,
    ]);
    const denyRun = fakeRun('/bin/false', answering('deny'));
    const denied = await permissionGate({ run: denyRun, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1' })(
      'Bash',
      input,
      callOptions(),
    );
    expect(denied).toEqual({ behavior: 'deny', message: 'The owner denied the call. Go on without it, or stop and say why.' });
    expect(denyRun.lines.at(-1)).toBe(`developer: owner denied ${hash}`);
  });

  it("launch: a sandbox network ask for a host outside the profile's list is refused without the owner", async () => {
    const run = fakeRun('/bin/false', answering('allow'));
    const gate = permissionGate({ run, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1', domains: ['registry.npmjs.org', '*.example.org'] });
    for (const host of ['github.com', 'evil.example', 'registry.npmjs.org.evil.example']) {
      expect(await gate('SandboxNetworkAccess', { host }, callOptions())).toMatchObject({ behavior: 'deny' });
    }
    expect(await gate('SandboxNetworkAccess', { host: 'registry.npmjs.org' }, callOptions())).toEqual({ behavior: 'allow', updatedInput: { host: 'registry.npmjs.org' } });
    expect(await gate('SandboxNetworkAccess', { host: 'a.example.org' }, callOptions())).toMatchObject({ behavior: 'allow' });
    const bare = permissionGate({ run, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1' });
    expect(await bare('SandboxNetworkAccess', { host: 'registry.npmjs.org' }, callOptions())).toMatchObject({ behavior: 'deny' });
    expect(await bare('SandboxNetworkAccess', {}, callOptions())).toMatchObject({ behavior: 'deny' });
    expect(run.lines).toEqual([]);
  });

  it('launch: the input hash leaves out the description, so a new description matches the grant', () => {
    const hash = inputHash({ command: 'git tag zz-built' });
    expect(inputHash({ command: 'git tag zz-built', description: 'Tag the build' })).toBe(hash);
    expect(inputHash({ description: 'Tag it again', command: 'git tag zz-built' })).toBe(hash);
    expect(inputHash({ command: 'git tag other', description: 'Tag the build' })).not.toBe(hash);
  });

  it('launch: a resumed session passes the same input hash once, and asks again for any other', async () => {
    const input = { command: 'git tag zz-built' };
    const run = fakeRun('/bin/false', answering('deny'));
    run.grants.add(`s-1 ${inputHash(input)}`);
    const gate = permissionGate({ run, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1' });
    expect(await gate('Bash', input, callOptions())).toEqual({ behavior: 'allow', updatedInput: input });
    expect(run.lines).toEqual([]);
    expect((await gate('Bash', input, callOptions()))?.behavior).toBe('deny');
    expect((await gate('Bash', { command: 'git tag other' }, callOptions()))?.behavior).toBe('deny');
  });

  it('stop: permission-prompt', async () => {
    vi.useFakeTimers();
    const input = { command: 'git tag zz-built' };
    const hash = inputHash(input);
    const run = fakeRun('/bin/false', answering('never'));
    const asked = permissionGate({ run, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-42' })('Bash', input, callOptions());
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await asked).toEqual({
      behavior: 'deny',
      message: 'The owner is away. The run suspends; end your step.',
      interrupt: true,
    });
    const detail = `Bash: git tag zz-built (input ${hash}, session s-42)`;
    expect(run.lines).toEqual([
      `developer: permission asked: ${detail}`,
      `developer: run suspended: permission-prompt: ${detail}`,
    ]);
    expect(run.first).toEqual({ stop: 'permission-prompt', detail });
  });

  it('launch: the stall timer pauses while a prompt waits and starts again from zero at the answer', async () => {
    vi.useFakeTimers();
    const stalls: string[] = [];
    const timer = new StallTimer(15, (last) => stalls.push(last), new SecretRedactor());
    timer.start();
    timer.touch('Bash: {"command":"npm test"}');
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    timer.pause();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(stalls).toEqual([]);
    timer.resume();
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(stalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(stalls).toEqual(['Bash: {"command":"npm test"}']);
  });

  it('stop: stalled', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'silent' });
    Object.assign(run, { stallMinutes: 0.002 });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toMatchObject({ kind: 'suspended', suspension: { stop: 'stalled' } });
    expect(run.lines.at(-1)).toMatch(/^developer: run suspended: stalled: /);
    await until(() => run.processes.children().length === 0);
    expect(run.processes.children()).toEqual([]);
  });

  it('interrupt: the owner stops one actor through its abort, the outcome names the session, and it is no failure, stall or suspension', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'silent' });
    const interrupts = new Map<string, () => void>();
    Object.assign(run, { interrupts });
    const launched = launchActor(run, step(box.folder));
    await until(() => run.sessions.length > 0 && interrupts.has('developer'));
    interrupts.get('developer')?.();
    expect(await launched).toEqual({ kind: 'interrupted', sessionId: 'stub-session-1', text: '' });
    expect(interrupts.size).toBe(0);
    expect(run.first).toBeUndefined();
    expect(run.lines).toEqual([]);
    await until(() => run.processes.children().length === 0);
  });

  it('stop: usage-limit', async () => {
    const recorded: StreamEvent = {
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt: 1796400000, rateLimitType: 'five_hour' },
      session_id: 's-1',
    };
    const suspension = usageLimitSuspension(recorded);
    expect(suspension?.stop).toBe('usage-limit');
    expect(suspendLine(suspension as Suspension)).toMatch(/^run suspended: usage limit, resets \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(usageLimitSuspension({ ...recorded, rate_limit_info: { status: 'allowed_warning' } })).toBeUndefined();
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'rate-limit' });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toMatchObject({ kind: 'suspended', suspension: { stop: 'usage-limit' } });
  });

  it('accounts: usage-limit suspends', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'rate-limit' });
    const profile = { ...developerProfile(), account: 'work', credentials: {} };
    const policy = launchPolicy(policyPlace(), () => profile);
    const work = claudeHome(profile.plugins.map((name) => ({ name, enabled: true })));
    const homes: Record<string, string> = { default: '/Users/someone/.claude', work };
    Object.assign(run, {
      policy,
      accounts: (name: string) => (homes[name] ? { name, home: homes[name] } : { refused: `no account ${name}` }),
    });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toMatchObject({ kind: 'suspended', suspension: { stop: 'usage-limit' } });
    expect(box.entries().filter((entry) => 'argv' in entry).map((entry) => entry.home)).toEqual([work]);
    expect(launchLines(run)[0]).toMatch(/ launch spec=ZZ-1 actor=developer account=work run-pid=/);
  });

  it('accounts: a launch uses exactly its own home', () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('allow'), { CLAUDE_CONFIG_DIR: '/h/.claude-account-work' });
    const folder = (home: string) => actorSdkOptions(run, step('/tmp'), { account: { name: 'work', home } }).env?.CLAUDE_CONFIG_DIR;
    expect([folder(join(run.policy.home, '.claude')), folder(run.policy.claudeHome), folder('/h/.claude-account-other')]).toEqual([
      undefined,
      run.policy.claudeHome,
      '/h/.claude-account-other',
    ]);
  });

  it("accounts: the account's state file and linked settings are denied", async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    const profile = { ...developerProfile(), account: 'work', credentials: {} };
    const work = claudeHome(profile.plugins.map((name) => ({ name, enabled: true })));
    const linked = join(mkdtempSync(join(tmpdir(), 'spec-run-linked-')), 'settings.json');
    renameSync(join(work, 'settings.json'), linked);
    symlinkSync(linked, join(work, 'settings.json'));
    Object.assign(run, { policy: launchPolicy(policyPlace(), () => profile), accounts: (name: string) => ({ name, home: work }) });
    await launchActor(run, step(box.folder));
    const argv = JSON.stringify(box.entries()[0]?.argv);
    expect(argv).toContain(join(work, '.claude.json'));
    expect(argv).toContain(realpathSync(linked));
  });

  it('mastra agent: the call policy places {tmp} at the agent tmp, under a linked temp folder', async () => {
    const place = policyPlace(linkedRoot());
    const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Stand In', '-c', 'user.email=stand-in@example.com', ...args], { cwd, encoding: 'utf8' });
    gitIn(place.repository, 'init', '-q');
    gitIn(place.repository, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
    gitIn(place.repository, 'worktree', 'add', '-q', '-b', 'ZZ-1', place.worktree);
    const state = join(place.home, 'state');
    const agentTmp = () => join(state, 'agent-tmp', readdirSync(join(state, 'agent-tmp'))[0] ?? '');
    const standIn = standInModel([() => [{ tool: WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE, input: { path: join(agentTmp(), 'note.txt'), content: 'x' } }], [{ text: 'done' }]]);
    const profile: ActorProfile = { ...developerProfile(), actor: 'researcher', runner: 'mastra-agent', mcpServers: [], credentials: {} };
    const quiet = tool('quiet', 'Do nothing.', {}, async () => ({ content: [] }));
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
    Object.assign(run, { policy: launchPolicy(place, () => profile), mastraAgent: { model: () => standIn.model, stateFolder: state }, actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [quiet] }) });
    const outcome = await launchActor(run, { owner: 'researcher', noteActor: 'researcher', role: 'actor', step: 'work', cwd: place.worktree, prompt: 'Note it.' });
    expect(outcome).toMatchObject({ kind: 'ended' });
    expect(run.lines.filter((line) => line.includes('permission asked') || line.includes('denied'))).toEqual([]);
    expect(JSON.stringify(standIn.prompts)).toContain('note.txt');
    expect(readdirSync(join(state, 'agent-tmp'))).toEqual([]);
  });

  it("telemetry: a Mastra agent's model span carries the context reading of its own spec, under a linked temp folder", async () => {
    const place = policyPlace(linkedRoot());
    const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Stand In', '-c', 'user.email=stand-in@example.com', ...args], { cwd, encoding: 'utf8' });
    gitIn(place.repository, 'init', '-q');
    gitIn(place.repository, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
    gitIn(place.repository, 'worktree', 'add', '-q', '-b', 'ZZ-1', place.worktree);
    const standIn = standInModel([[{ text: 'done' }]]);
    const profile: ActorProfile = { ...developerProfile(), actor: 'researcher', runner: 'mastra-agent', mcpServers: [], credentials: {} };
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
    const metered = meteredObservation('researcher');
    const quiet = tool('quiet', 'Do nothing.', {}, async () => ({ content: [] }));
    Object.assign(run, {
      observation: metered.observation,
      policy: launchPolicy(place, () => profile),
      mastraAgent: { model: () => standIn.model, stateFolder: join(place.home, 'state') },
      actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [quiet] }),
    });
    try {
      const outcome = await launchActor(run, { owner: 'researcher', noteActor: 'researcher', role: 'actor', step: 'work', cwd: place.worktree, prompt: 'Say done.' });
      expect(outcome).toMatchObject({ kind: 'ended' });
      expect(await metered.modelContext()).toEqual([111_111]);
    } finally {
      await metered.close();
    }
  });

  it('mastra agent: refused for the developer', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    Object.assign(run, { policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), runner: 'mastra-agent', credentials: {} })) });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toMatchObject({ kind: 'failed', reason: BUILDERS_REFUSED });
    expect(run.lines).toEqual([`developer: run refused: launch: ${BUILDERS_REFUSED}`]);
    expect(box.entries()).toEqual([]);
  });

  it("browser: a launch with the browser server closes the browser at the session's end and leaves the run's set", async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    let closed = 0;
    let added = 0;
    class SeenBrowsers extends Set<{ close(): Promise<void> }> {
      override add(browser: { close(): Promise<void> }): this {
        added += 1;
        const close = browser.close.bind(browser);
        browser.close = async () => {
          closed += 1;
          await close();
        };
        return super.add(browser);
      }
    }
    const browsers = new SeenBrowsers();
    Object.assign(run, { browsers, policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), actor: 'researcher', mcpServers: [BROWSER_SERVER_NAME], browser: { hosts: [] } })) });
    await launchActor(run, { ...step(box.folder), owner: 'researcher', noteActor: 'researcher' });
    expect([added, closed, browsers.size]).toEqual([1, 1, 0]);
  });

  it('mastra agent: refused for the critic of the developer and of qa', async () => {
    for (const noteActor of ['developer', 'qa']) {
      const box = stubBox('protocol');
      const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
      Object.assign(run, { policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), actor: 'critic', runner: 'mastra-agent', credentials: {} })) });
      const outcome = await launchActor(run, { ...step(box.folder), owner: noteActor, noteActor, role: 'critic', step: 'critique' });
      expect(outcome).toMatchObject({ kind: 'failed', reason: BUILDERS_REFUSED });
      expect(run.lines).toEqual([`${noteActor}: run refused: launch: ${BUILDERS_REFUSED}`]);
      expect(box.entries()).toEqual([]);
    }
  });

  it('launch: an unlisted server fails the step', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'unlisted-server' });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toEqual({ kind: 'failed', sessionId: 'stub-session-1', reason: 'server not in the profile: stranger' });
    expect(run.lines).toEqual(['developer: server not in the profile: stranger']);
  });

  it("launch: a step over a stub claude writes the launch log's two lines and answers a permission live", async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'permission' });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toEqual({ kind: 'ended', sessionId: 'stub-session-1', text: 'done' });
    const [launch, end, ...rest] = launchLines(run);
    expect(rest).toEqual([]);
    expect(launch).toMatch(
      new RegExp(`^\\S+ launch spec=ZZ-1 actor=developer account=default run-pid=${process.pid} pid=\\d+ session=stub-session-1 args=.*--permission-mode`),
    );
    expect(launch).not.toMatch(/dangerously|bypassPermissions/);
    expect(end).toMatch(/^\S+ end spec=ZZ-1 session=stub-session-1 cost=0\.0123$/);
    const hash = inputHash({ command: 'git tag zz-built' });
    expect(run.lines).toEqual([
      `developer: permission asked: Bash: git tag zz-built (input ${hash}, session stub-session-1)`,
      `developer: owner allowed ${hash}`,
    ]);
    expect(box.entries().find((entry) => 'permission' in entry)).toMatchObject({ permission: { behavior: 'allow' } });
    expect(box.entries()[0]).toMatchObject({ key: false, actor: 'ZZ-1', home: run.policy.claudeHome });
    expect(run.sessions).toEqual(['developer stub-session-1']);
  });

  it('launch: a resume passes the session ID to the CLI', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    const outcome = await launchActor(run, step(box.folder, 'session-from-before'));
    expect(outcome).toEqual({ kind: 'ended', sessionId: 'session-from-before', text: 'done' });
    expect(box.entries()[0]?.argv).toContain('--resume=session-from-before');
  });
});
