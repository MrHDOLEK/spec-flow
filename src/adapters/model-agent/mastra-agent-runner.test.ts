import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { LocalSandbox, WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { callbackRun, callPolicy, inboxOf } from '../../actor-callbacks/callback-run.fixture.ts';
import { developerProfile } from '../../actor-profiles/launch-policy.fixture.ts';
import type { ActorProfile, RunnerEvent } from '../../core/process-engine/values/index.ts';
import type { RunnerStep } from '../../core/process-engine/io/index.ts';
import { FLOW_SERVER_NAME } from '../../processes/spec-flow/values/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { placedProfile } from '../../actor-profiles/profile-places.ts';
import { stallMark } from '../../actor-launch/model-agent-launch.ts';
import { dockerMounts, dockerProbeRefusal, PROBE_PREFIX } from './docker-agent-sandbox.ts';
import { ACCEPTED_RISK_LINE, agentTmpFolder, claudeTmpRoot, RUN_TMP_FOLDER } from './local-agent-sandbox.ts';
import { MAIN_CHECKOUT_REFUSAL, type MastraAgentHost, type MastraAgentLaunch, mastraAgentRunner, modelInputChecked } from './mastra-agent-runner.ts';
import { NO_HOOKS, runSideOutput, runSideRefusal } from './run-side-git.ts';
import { KEYCHAIN_SERVICES, runSeatbeltProfile } from './seatbelt-profile.ts';
import { type ScriptedPart, type ScriptedTurn, type StandInUsage, standInModel } from './stand-in-model.fixture.ts';

const { FILESYSTEM, SANDBOX } = WORKSPACE_TOOLS;
const MASTRA_MARKER = '; mastra-generated-profile (regenerated on every start)';
const AGENT_TEST_MS = 60_000;

type Spot = { root: string; home: string; main: string; worktree: string; state: string; tmp: string; notes: string };

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function git(spot: Spot, cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: spot.home, GIT_CONFIG_NOSYSTEM: '1' } });
}

function spotOf(): Spot {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-mastra-')));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const spot = {
    root,
    home: join(root, 'home'),
    main: join(root, 'repo'),
    worktree: join(root, 'repo-ZZ-1'),
    state: join(root, 'state'),
    tmp: join(root, 'tmp'),
    notes: join(root, 'notes'),
  };
  for (const folder of [spot.home, spot.main, spot.state, spot.tmp, spot.notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(spot.home, '.gitconfig'), '[user]\n\tname = Stand In\n\temail = stand-in@example.com\n[init]\n\tdefaultBranch = main\n');
  git(spot, spot.main, 'init', '-q');
  git(spot, spot.main, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  git(spot, spot.main, 'worktree', 'add', '-q', '-b', 'ZZ-1', spot.worktree);
  return spot;
}

function profileOf(kind: 'local' | 'docker' = 'local'): ActorProfile {
  const profile = developerProfile();
  return { ...profile, actor: 'researcher', runner: 'mastra-agent', sandbox: { ...profile.sandbox, kind } };
}

function agentRun(redactor = new SecretRedactor(), inbox = inboxOf({})) {
  return { ...callbackRun('allow'), specId: 'ZZ-1', redactor, inbox, suspended: () => undefined };
}

type Agent = { run: ReturnType<typeof agentRun>; prompts: unknown[]; events: RunnerEvent[]; go: (profile?: ActorProfile) => ReturnType<ReturnType<typeof mastraAgentRunner>['run']> };

type AgentOptions = { run?: ReturnType<typeof agentRun>; host?: MastraAgentHost; servers?: MastraAgentLaunch['servers']; worktree?: string; usage?: StandInUsage };

function agentOf(spot: Spot, turns: readonly ScriptedTurn[], options: AgentOptions = {}): Agent {
  const standIn = standInModel(turns, options.usage);
  const run = options.run ?? agentRun();
  const events: RunnerEvent[] = [];
  const tmp = agentTmpFolder(spot.state, 'ZZ-1', 'researcher');
  const launch: MastraAgentLaunch = {
    run,
    home: spot.home,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: spot.home, KEPT: 'kept' },
    places: { '{tmp}': tmp, '{worktree}': options.worktree ?? spot.worktree, '{git}': join(spot.main, '.git'), '{repository}': spot.main, '{notes}': spot.notes },
    callPolicy: callPolicy({ home: spot.home, worktree: spot.worktree, repository: spot.main, tmp, notes: spot.notes }),
    systemPrompt: 'You are a stand-in.',
    servers: options.servers ?? {},
    host: { model: () => standIn.model, stateFolder: spot.state, ...options.host },
  };
  const runner = mastraAgentRunner(launch);
  const go = (profile = profileOf()) => {
    const placed = placedProfile(profile, launch.places, spot.home);
    const step: RunnerStep = { owner: 'researcher', noteActor: 'researcher', role: 'actor', step: 'work', cwd: spot.worktree, prompt: 'Do the work.', profile: placed };
    return runner.run(step, (event) => events.push(event), new AbortController().signal);
  };
  return { run, prompts: standIn.prompts, events, go };
}

function seen(prompts: unknown[]): string {
  return JSON.stringify(prompts);
}

function shell(command: string): ScriptedPart {
  return { tool: SANDBOX.EXECUTE_COMMAND, input: { command } };
}

function executable(path: string, text: string): void {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
}

describe('mastra agent runner', () => {
  it(
    'mastra agent: flow tools, the shell, a refusal, told words and redaction over a stand-in model',
    async () => {
      const spot = spotOf();
      const redactor = new SecretRedactor();
      redactor.remember('SPEC_VAULT_KEY', 'vault-secret-value');
      const inbox = inboxOf({ researcher: ['use the short form'] });
      const say = tool('say', 'Say the words.', { words: z.string() }, async ({ words }) => ({ content: [{ type: 'text' as const, text: `said ${words}` }] }));
      const agent = agentOf(
        spot,
        [
          [{ tool: `mcp__${FLOW_SERVER_NAME}__say`, input: { words: 'hello' } }],
          [shell('printf vault-secret-value; echo built > built.txt')],
          [shell('git push --force origin ZZ-1')],
          [{ text: 'finished vault-secret-value' }],
        ],
        { run: agentRun(redactor, inbox), servers: { [FLOW_SERVER_NAME]: createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [say] }) } },
      );
      const outcome = await agent.go();
      expect(outcome).toMatchObject({ kind: 'ended', text: 'finished [secret: SPEC_VAULT_KEY]' });
      expect(agent.events.filter((event) => event.kind === 'tool-call').map((event) => event.name)).toEqual([
        `mcp__${FLOW_SERVER_NAME}__say`,
        SANDBOX.EXECUTE_COMMAND,
        SANDBOX.EXECUTE_COMMAND,
      ]);
      expect(agent.events.some((event) => event.kind === 'usage' && event.usage.uncachedInputTokens === 10)).toBe(true);
      expect(seen(agent.prompts.slice(1, 2))).toContain('said hello');
      expect(readFileSync(join(spot.worktree, 'built.txt'), 'utf8')).toBe('built\n');
      expect(agent.run.lines.some((line) => line.startsWith('researcher: run refused: Bash: '))).toBe(true);
      expect(seen(agent.prompts)).toContain('use the short form');
      expect(inbox.deliveredHashes).toEqual(['h1']);
      expect(seen(agent.prompts)).not.toContain('vault-secret-value');
    },
    AGENT_TEST_MS,
  );

  it(
    'mastra agent: local sandbox',
    async () => {
      const spot = spotOf();
      const agent = agentOf(spot, [
        [shell('pwd; printf "tmp=%s\\n" "$TMPDIR"; env | sort; curl -s -m 3 https://example.com >/dev/null; echo "curl=$?"')],
        [{ tool: FILESYSTEM.WRITE_FILE, input: { path: join(spot.root, 'outside.txt'), content: 'x' } }],
        [{ text: 'done' }],
      ]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      const output = seen(agent.prompts.slice(1, 2));
      expect(output).toContain(spot.worktree);
      expect(output).toContain(`tmp=${join(spot.state, 'agent-tmp', 'ZZ-1-researcher-')}`);
      expect(output).toContain('KEPT=kept');
      expect(output).not.toContain('VITEST');
      expect(output).not.toContain('curl=0');
      expect(existsSync(join(spot.root, 'outside.txt'))).toBe(false);
      const main = agentOf(spot, [[{ text: 'done' }]], { worktree: spot.main });
      expect(await main.go()).toMatchObject({ kind: 'failed', reason: `${MAIN_CHECKOUT_REFUSAL} ${spot.main}` });
      expect(main.run.lines).toEqual([`researcher: run refused: launch: ${MAIN_CHECKOUT_REFUSAL} ${spot.main}`]);
    },
    AGENT_TEST_MS,
  );

  it(
    'mastra agent: accepted risk line on macOS',
    async () => {
      const agent = agentOf(spotOf(), [[{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended', text: 'done' });
      expect(agent.run.lines).toEqual(process.platform === 'darwin' ? [`researcher: ${ACCEPTED_RISK_LINE}`] : []);
    },
    AGENT_TEST_MS,
  );

  it(
    'mastra agent: no write to another actor tmp',
    async () => {
      const spot = spotOf();
      const other = join(realpathSync(tmpdir()), RUN_TMP_FOLDER, `ZZ-9-analyst-${randomBytes(4).toString('hex')}`);
      mkdirSync(other, { recursive: true });
      cleanups.push(() => rmSync(other, { recursive: true, force: true }));
      const claudeProbe = join(claudeTmpRoot(), `spec-run-probe-${randomBytes(4).toString('hex')}`);
      cleanups.push(() => rmSync(claudeProbe, { force: true }));
      const agent = agentOf(spot, [[shell(`echo planted > ${other}/planted; echo planted > ${claudeProbe}; echo own > "$TMPDIR/own"; cat "$TMPDIR/own"`)], [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(existsSync(join(other, 'planted'))).toBe(false);
      expect(existsSync(claudeProbe)).toBe(false);
      expect(seen(agent.prompts.slice(1, 2))).toContain('own');
    },
    AGENT_TEST_MS,
  );

  it(
    'mastra agent: write_file to the git folder is denied',
    async () => {
      const spot = spotOf();
      const gitFile = readFileSync(join(spot.worktree, '.git'), 'utf8');
      const hook = join(spot.main, '.git', 'hooks', 'pre-commit');
      const agent = agentOf(spot, [
        [{ tool: FILESYSTEM.WRITE_FILE, input: { path: '.git', content: 'gitdir: /elsewhere' } }],
        [{ tool: FILESYSTEM.WRITE_FILE, input: { path: hook, content: '#!/bin/sh\n' } }],
        [shell(`echo planted > ${join(spot.main, '.git', 'planted')}`)],
        [{ text: 'done' }],
      ]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(readFileSync(join(spot.worktree, '.git'), 'utf8')).toBe(gitFile);
      expect(existsSync(hook)).toBe(false);
      expect(existsSync(join(spot.main, '.git', 'planted'))).toBe(false);
      expect(agent.run.lines).toContain(`researcher: run refused: Write: a write the sandbox denies: ${join(spot.worktree, '.git')}`);
      expect(agent.run.lines).toContain(`researcher: run refused: Write: a write the sandbox denies: ${join(spot.main, '.git')}`);
    },
    AGENT_TEST_MS,
  );

  it('mastra agent: profile has no keychain services', async () => {
    const spot = spotOf();
    const generated = join(spot.root, 'mastra.sb');
    const paths = { readOnly: true, readWritePaths: [spot.tmp], denyWritePaths: [join(spot.main, '.git'), join(spot.worktree, '.git')] };
    const sandbox = new LocalSandbox({ workingDirectory: spot.worktree, isolation: 'seatbelt', nativeSandbox: { allowNetwork: false, ...paths, seatbeltProfilePath: generated } });
    await sandbox.start();
    await sandbox.destroy();
    const mastra = readFileSync(generated, 'utf8').split('\n');
    const ours = runSeatbeltProfile(spot.worktree, paths);
    for (const service of KEYCHAIN_SERVICES) expect(ours).not.toContain(service);
    expect(ours).not.toContain(MASTRA_MARKER);
    expect(ours.split('\n')).toEqual(mastra.filter((line) => line !== MASTRA_MARKER && !KEYCHAIN_SERVICES.some((service) => line.includes(service))));
  });

  it(
    'mastra agent: run-side git pins its config',
    async () => {
      const spot = spotOf();
      const plantedHooks = join(spot.root, 'planted-hooks');
      const ownerHooks = join(spot.root, 'owner-hooks');
      const repositoryHooks = join(spot.worktree, 'repository-hooks');
      for (const folder of [plantedHooks, ownerHooks, repositoryHooks]) mkdirSync(folder);
      executable(join(plantedHooks, 'pre-commit'), `#!/bin/sh\ntouch ${join(spot.root, 'planted-ran')}\n`);
      executable(join(repositoryHooks, 'pre-commit'), `#!/bin/sh\ntouch ${join(spot.root, 'repository-ran')}\n`);
      executable(join(ownerHooks, 'pre-commit'), `#!/bin/sh\ntouch ${join(spot.root, 'owner-ran')}\nfolder="$(git config --get agents.repoHooks)"\nif [ -n "$folder" ]; then "$folder/pre-commit"; fi\nexit 0\n`);
      git(spot, spot.main, 'config', '--global', 'core.hooksPath', ownerHooks);
      git(spot, spot.worktree, 'config', 'core.hooksPath', plantedHooks);
      git(spot, spot.worktree, 'config', 'agents.repoHooks', repositoryHooks);
      writeFileSync(join(spot.worktree, 'a.txt'), 'a\n');
      const agent = agentOf(spot, [[{ tool: 'git_add', input: { args: ['a.txt'] } }], [{ tool: 'git_commit', input: { args: ['-m', 'feat: add a'] } }], [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(git(spot, spot.worktree, 'log', '-1', '--format=%s')).toBe('feat: add a\n');
      expect(existsSync(join(spot.root, 'owner-ran'))).toBe(true);
      expect(existsSync(join(spot.root, 'planted-ran'))).toBe(false);
      expect(existsSync(join(spot.root, 'repository-ran'))).toBe(false);
    },
    AGENT_TEST_MS,
  );

  it(
    'mastra agent: run-side git refuses a program option and a stray repository',
    async () => {
      const spot = spotOf();
      const stray = join(spot.root, 'stray.git');
      git(spot, spot.root, 'init', '-q', '--bare', stray);
      executable(join(stray, 'hooks', 'pre-receive'), `#!/bin/sh\ntouch ${join(spot.root, 'ran-stray')}\n`);
      const marked = (name: string) => `touch ${join(spot.root, `ran-${name}`)};`;
      const calls: [string, string[]][] = [
        ['git_fetch', [`--upload-pack=${marked('upload')} git-upload-pack`, spot.main]],
        ['git_fetch', [`--upload=${marked('prefix')} git-upload-pack`, spot.main]],
        ['git_push', [`--receive-pack=${marked('receive')} git-receive-pack`, stray, 'HEAD:refs/heads/a']],
        ['git_push', [`--exec=${marked('exec')} git-receive-pack`, stray, 'HEAD:refs/heads/b']],
        ['git_push', [stray, 'HEAD:refs/heads/c']],
      ];
      const agent = agentOf(spot, [...calls.map(([tool, args]) => [{ tool, input: { args } }]), [{ text: 'done' }]]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      for (const name of ['upload', 'prefix', 'receive', 'exec', 'stray']) expect(existsSync(join(spot.root, `ran-${name}`))).toBe(false);
      expect(agent.run.lines.filter((line) => line.startsWith('researcher: run refused: Bash: '))).toHaveLength(calls.length);
      const known = { remotes: ['origin'] };
      expect(runSideRefusal(known, 'gh', ['alias', 'set', '--shell', 'x', 'touch y'])).toMatch(/^gh runs only /);
      expect(runSideRefusal(known, 'gh', ['extension', 'install', 'x/y'])).toMatch(/^gh runs only /);
      expect(runSideRefusal(known, 'git_commit', ['-c', 'HEAD'])).toBe('git commit with -c, which runs a program on the host');
      expect(runSideRefusal(known, 'git_push', ['origin', '--repo=elsewhere'])).toMatch(/--repo/);
      expect([runSideRefusal(known, 'gh', ['pr', 'view', '12']), runSideRefusal(known, 'git_push', ['origin', 'HEAD:refs/heads/x']), runSideRefusal(known, 'git_commit', ['-m', 'feat: x'])]).toEqual([undefined, undefined, undefined]);
    },
    AGENT_TEST_MS,
  );

  it(
    'mastra agent: writes only where the profile allows',
    async () => {
      const spot = spotOf();
      const base = profileOf();
      const reader: ActorProfile = { ...base, tools: ['Read', 'Bash'], sandbox: { ...base.sandbox, write: ['{tmp}'] } };
      const agent = agentOf(spot, [
        [shell('echo planted > planted.txt; echo own > "$TMPDIR/own"; cat "$TMPDIR/own"')],
        [{ tool: FILESYSTEM.WRITE_FILE, input: { path: 'written.txt', content: 'x' } }],
        [{ text: 'done' }],
      ]);
      expect(await agent.go(reader)).toMatchObject({ kind: 'ended' });
      expect(existsSync(join(spot.worktree, 'planted.txt'))).toBe(false);
      expect(existsSync(join(spot.worktree, 'written.txt'))).toBe(false);
      expect(seen(agent.prompts.slice(1, 2))).toContain('own');
      expect(agent.run.lines).toContain('researcher: run refused: Write: the profile does not list the tool Write');
      const places = { worktree: spot.worktree, gitFolder: join(spot.main, '.git'), stateFolder: spot.state, specId: 'ZZ-1', owner: 'researcher', tmp: spot.tmp, writes: [spot.tmp], denyWrites: [] };
      expect(dockerMounts(places).slice(0, 2)).toEqual([
        { type: 'bind', source: spot.worktree, target: spot.worktree, readOnly: true },
        { type: 'bind', source: spot.tmp, target: spot.tmp },
      ]);
    },
    AGENT_TEST_MS,
  );

  it('mastra agent: redaction before a cut', () => {
    const secret = 'vault-secret-value-0123456789abcdef';
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', secret);
    const git = { worktree: '/w', gitDir: '/w/.git', hooksPath: NO_HOOKS, env: {}, remotes: [], redact: (text: string) => redactor.redact(text) };
    expect(runSideOutput(git, `${secret}${'x'.repeat(20_000 - 17)}`)).not.toContain(secret.slice(-12));
    const lead = `${SANDBOX.EXECUTE_COMMAND}: {"command":"`;
    const mark = stallMark({ kind: 'tool-call', id: 'call-1', name: SANDBOX.EXECUTE_COMMAND, input: { command: `${'x'.repeat(160 - lead.length - 17)}${secret}` } }, redactor);
    expect(mark).not.toContain(secret.slice(0, 12));
  });

  it('mastra agent: the model-input check is on by default', () => {
    expect([modelInputChecked({}), modelInputChecked({ dockerHost: 'unix:///docker.sock' }), modelInputChecked({ checkModelInput: false })]).toEqual([true, true, false]);
  });

  it(
    'mastra agent: the meter counts uncached input',
    async () => {
      const agent = agentOf(spotOf(), [[{ text: 'done' }]], { usage: { inputTokens: 100_000, outputTokens: 2, totalTokens: 100_002, cachedInputTokens: 90_000 } });
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      const usage = agent.events.find((event) => event.kind === 'usage');
      expect(usage).toMatchObject({ usage: { uncachedInputTokens: 10_000, cacheReadTokens: 90_000, cacheCreationTokens: 0 }, model: profileOf().model });
    },
    AGENT_TEST_MS,
  );
});

describe('docker sandbox', () => {
  it('docker: a host that does not see the worktree is refused', async () => {
    const spot = spotOf();
    const agent = agentOf(spot, [[{ text: 'done' }]], { host: { dockerHost: 'tcp://docker.invalid:2375', probe: async () => undefined } });
    const reason = `the Docker host does not see ${spot.worktree}`;
    expect(await agent.go(profileOf('docker'))).toMatchObject({ kind: 'failed', reason });
    expect(agent.run.lines).toEqual([`researcher: run refused: launch: ${reason}`]);
  });

  it('docker: the probe leaves git status clean', async () => {
    const spot = spotOf();
    let during = '';
    const seenProbe = async (worktree: string, fileName: string) => {
      during = git(spot, worktree, 'status', '--porcelain', '--untracked-files=all');
      return readFileSync(join(worktree, fileName), 'utf8');
    };
    expect(await dockerProbeRefusal(spot.worktree, seenProbe)).toBeUndefined();
    expect(during).toContain(PROBE_PREFIX);
    expect(await dockerProbeRefusal(spot.worktree, async () => Promise.reject(new Error('no route')))).toBe(`the Docker host does not see ${spot.worktree}: no route`);
    expect(git(spot, spot.worktree, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it('docker: one mount per target, a written worktree writable and git read-only', () => {
    const spot = spotOf();
    const gitFolder = join(spot.main, '.git');
    const dotGit = join(spot.worktree, '.git');
    const places = { worktree: spot.worktree, gitFolder, stateFolder: spot.state, specId: 'ZZ-1', owner: 'researcher', tmp: spot.tmp, writes: [spot.worktree, dotGit, gitFolder, spot.tmp], denyWrites: [] };
    expect(dockerMounts(places)).toEqual([
      { type: 'bind', source: spot.worktree, target: spot.worktree },
      { type: 'bind', source: spot.tmp, target: spot.tmp },
      { type: 'bind', source: dotGit, target: dotGit, readOnly: true },
      { type: 'bind', source: gitFolder, target: gitFolder, readOnly: true },
    ]);
  });

  it('docker: a write path spelled with a trailing slash is the same mount as the worktree', () => {
    const spot = spotOf();
    const gitFolder = join(spot.main, '.git');
    const places = { worktree: spot.worktree, gitFolder, stateFolder: spot.state, specId: 'ZZ-1', owner: 'researcher', tmp: spot.tmp, writes: [`${spot.worktree}/`], denyWrites: [] };
    const mounts = dockerMounts(places);
    expect(mounts.filter((mount) => mount.target === spot.worktree || mount.target === `${spot.worktree}/`)).toEqual([{ type: 'bind', source: spot.worktree, target: spot.worktree }]);
  });
});
