import { mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { policyPlace } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { developerProfile, launchPolicy } from './launch-policy.fixture.ts';
import { FLOW_SERVER_NAME, suspendLine, type Suspension } from '#processes/spec-flow/values';
import { BROWSER_SERVER_NAME, type AgentProfile, type Effort } from '#engine/values';
import { answering, type FakeRun, fakeRun, launchActor, meteredObservation, step } from './launch-run.fixture.ts';
import { inputHash } from '#engine/operators';
import { claudeHome } from './claude-home.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { actorEnvironment, actorModel, actorSdkOptions, permissionGate, StallTimer, type StreamEvent, usageLimitSuspension } from './index.ts';
import { stubBox } from './stub-claude.fixture.ts';
import { type ClaudeAccounts, launchAccounts } from '#adapters/agent-accounts';
import type { LaunchStep } from './launch-run.fixture.ts';
import type { RunLaunchPolicy } from './launch-policy.fixture.ts';

function accountsIn(policy: RunLaunchPolicy, accounts: ClaudeAccounts) {
  return launchAccounts(accounts, { home: policy.home, defaultHome: policy.claudeHome });
}

function launchLines(run: FakeRun): string[] {
  return readFileSync(run.launchLog.path, 'utf8').trimEnd().split('\n');
}

function callOptions(title?: string) {
  return { signal: new AbortController().signal, toolUseID: 'tool-1', requestId: 'request-1', ...(title ? { title } : {}) };
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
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
    expect(options.settings).toEqual({ disableAllHooks: true, attribution: { commit: '', pr: '', sessionUrl: false }, includeGitInstructions: false });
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

  it("launch: the request's skills reach the options, and the run's mode keeps the launch level", () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('allow'));

    const options = actorSdkOptions({ ...run, permissionMode: () => 'boundary' }, step('/tmp'), { request: { skills: ['spec-flow'] } });

    expect({ skills: options.skills, permissionMode: options.permissionMode, bypass: options.allowDangerouslySkipPermissions }).toEqual({
      skills: ['spec-flow'],
      permissionMode: 'bypassPermissions',
      bypass: true,
    });
  });

  it('launch: model from the profile', async () => {
    const chosen = (model?: string, effort?: Effort): AgentProfile => ({ ...developerProfile(), credentials: {}, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
    const bare: AgentProfile = { ...chosen(), model: undefined, effort: undefined };
    const picked = (profile: AgentProfile, owner: string, noteActor: string, role: LaunchStep['role']) => {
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

  it('launch: a sandbox network ask for a host that only the public web entry covers is refused', async () => {
    const run = fakeRun('/bin/false', answering('allow'));
    const gate = permissionGate({ run, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1', domains: ['*', 'registry.npmjs.org'] });

    const answers: string[] = [];
    for (const host of ['example.org', 'a.b.example.dev', '*', 'a.*', 'registry.npmjs.org']) answers.push(`${host} ${(await gate('SandboxNetworkAccess', { host }, callOptions()))?.behavior}`);

    expect(answers).toEqual(['example.org deny', 'a.b.example.dev deny', '* deny', 'a.* deny', 'registry.npmjs.org allow']);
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
      accounts: accountsIn(policy, (name) => (homes[name] ? { name, home: homes[name] } : { refused: `no account ${name}` })),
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
    const policy = launchPolicy(policyPlace(), () => profile);
    Object.assign(run, { policy, accounts: accountsIn(policy, (name) => ({ name, home: work })) });
    await launchActor(run, step(box.folder));
    const argv = JSON.stringify(box.entries()[0]?.argv);
    expect(argv).toContain(join(work, '.claude.json'));
    expect(argv).toContain(realpathSync(linked));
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
    Object.assign(run, { browsers, policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), name: 'researcher', toolServers: [BROWSER_SERVER_NAME], browser: { hosts: [] } })) });
    await launchActor(run, { ...step(box.folder), owner: 'researcher', noteActor: 'researcher' });
    expect([added, closed, browsers.size]).toEqual([1, 1, 0]);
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
