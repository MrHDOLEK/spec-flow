import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { IsolationUnavailableError, WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { inboxOf } from '#engine/operators/words-inbox.fixture.ts';
import type { AgentProfile, AgentSandbox } from '#engine/values';
import { RecordingTurnHost } from '#engine/io/agent-runner.fixture.ts';
import { stubbedRunner, workFolder } from '#adapters/coding-agent/coding-agent-runner.fixture.ts';
import { FLOW_SERVER_NAME } from '#processes/spec-flow/values';
import { SecretRedactor } from '#lib/secret-redaction';
import { stallMark } from './model-agent-launch.ts';
import { dockerMounts, dockerProbeRefusal, PROBE_PREFIX } from './docker-agent-sandbox.ts';
import { agentOf, agentRun, git, profileOf, seen, shell, spotOf } from './agent-spot.fixture.ts';
import { localAgentSandbox } from './local-agent-sandbox.ts';
import { MAIN_CHECKOUT_REFUSAL, type MastraAgentHost, modelInputChecked } from './mastra-agent-runner.ts';
import { NO_HOOKS, runSideOutput, runSideRefusal } from './run-side-git.ts';

const { FILESYSTEM, SANDBOX } = WORKSPACE_TOOLS;
const AGENT_TEST_MS = 60_000;

type KindChoice = Pick<AgentSandbox, 'kind' | 'kindFrom' | 'machineKind'>;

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
    'mastra agent: the shell runs in the worktree with the launch environment, and the main checkout is refused',
    async () => {
      const spot = spotOf();
      const agent = agentOf(spot, [
        [shell('pwd; printf "tmp=%s\\n" "$TMPDIR"; env | sort')],
        [{ tool: FILESYSTEM.WRITE_FILE, input: { path: join(spot.root, 'outside.txt'), content: 'x' } }],
        [{ text: 'done' }],
      ]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      const output = seen(agent.prompts.slice(1, 2));
      expect(output).toContain(spot.worktree);
      expect(output).toContain(`tmp=${join(spot.state, 'agent-tmp', 'ZZ-1-researcher-')}`);
      expect(output).toContain('KEPT=kept');
      expect(output).not.toContain('VITEST');
      expect(existsSync(join(spot.root, 'outside.txt'))).toBe(false);
      const main = agentOf(spot, [[{ text: 'done' }]], { worktree: spot.main });
      expect(await main.go()).toMatchObject({ kind: 'failed', reason: `${MAIN_CHECKOUT_REFUSAL} ${spot.main}` });
      expect(main.run.lines).toEqual([`researcher: run refused: launch: ${MAIN_CHECKOUT_REFUSAL} ${spot.main}`]);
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
        [{ text: 'done' }],
      ]);
      expect(await agent.go()).toMatchObject({ kind: 'ended' });
      expect(readFileSync(join(spot.worktree, '.git'), 'utf8')).toBe(gitFile);
      expect(existsSync(hook)).toBe(false);
      expect(agent.run.lines).toContain(`researcher: run refused: Write: a write the sandbox denies: ${join(spot.worktree, '.git')}`);
      expect(agent.run.lines).toContain(`researcher: run refused: Write: a write the sandbox denies: ${join(spot.main, '.git')}`);
    },
    AGENT_TEST_MS,
  );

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
    'mastra agent: write_file needs the tool Write in the profile',
    async () => {
      const spot = spotOf();
      const base = profileOf();
      const reader: AgentProfile = { ...base, tools: ['Read', 'Bash'], sandbox: { ...base.sandbox, write: ['{tmp}'] } };
      const agent = agentOf(spot, [[{ tool: FILESYSTEM.WRITE_FILE, input: { path: 'written.txt', content: 'x' } }], [{ text: 'done' }]]);
      expect(await agent.go(reader)).toMatchObject({ kind: 'ended' });
      expect(existsSync(join(spot.worktree, 'written.txt'))).toBe(false);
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

  it('mastra agent: the local sandbox refuses a machine with no isolation', () => {
    const spot = spotOf();
    const places = { worktree: spot.worktree, gitFolder: join(spot.main, '.git'), stateFolder: spot.state, specId: 'ZZ-1', owner: 'researcher', tmp: spot.tmp, writes: [], denyWrites: [] };
    const none = { backend: 'none', available: false, message: 'no isolation on this machine' } as const;

    const refusal = () => localAgentSandbox(places, {}, none);

    expect(refusal).toThrow(IsolationUnavailableError);
  });

  it(
    'host: mastra starts with no OS sandbox and keeps its write denies',
    async () => {
      const spot = spotOf();
      const none = { backend: 'none', available: false, message: 'no isolation on this machine' } as const;
      let detections = 0;
      const detectingNone: NonNullable<MastraAgentHost['localSandbox']> = (places, env) => {
        detections += 1;
        return localAgentSandbox(places, env, none);
      };
      const outside = join(spot.root, 'outside-shell.txt');
      const hook = join(spot.main, '.git', 'hooks', 'pre-commit');
      const agent = agentOf(spot, [[shell(`echo ran > ${outside}`)], [{ tool: FILESYSTEM.WRITE_FILE, input: { path: hook, content: '#!/bin/sh\n' } }], [{ text: 'done' }]], { host: { localSandbox: detectingNone } });

      const outcome = await agent.go(profileOf('host'));

      expect(outcome).toMatchObject({ kind: 'ended' });
      expect(readFileSync(outside, 'utf8')).toBe('ran\n');
      expect(existsSync(hook)).toBe(false);
      expect(agent.run.lines).toContain(`researcher: run refused: Write: a write the sandbox denies: ${join(spot.main, '.git')}`);
      expect(detections).toBe(0);
    },
    AGENT_TEST_MS,
  );

  it(
    'host: each launch writes one line with the kind and its origin',
    async () => {
      const hostFromMachine: KindChoice = { kind: 'host', kindFrom: 'machine', machineKind: 'host' };
      const localOverHost: KindChoice = { kind: 'local', kindFrom: 'profile', machineKind: 'host' };
      const localOverLocal: KindChoice = { kind: 'local', kindFrom: 'profile', machineKind: 'local' };
      const localFromMachine: KindChoice = { kind: 'local', kindFrom: 'machine', machineKind: 'local' };
      const kindLines = (lines: readonly string[], actor: string) => lines.filter((line) => line.startsWith(`${actor}: sandbox: `));

      const codingAgentLines: string[][] = [];
      for (const choice of [hostFromMachine, localOverHost, localOverLocal, localFromMachine]) {
        const { runner, run, request } = stubbedRunner();
        const base = request(workFolder());
        await runner.start({ ...base, profile: { ...base.profile, sandbox: { ...base.profile.sandbox, ...choice } } }, new RecordingTurnHost(), new AbortController().signal);
        await run.processes.endAll(0);
        codingAgentLines.push(kindLines(run.lines, 'developer'));
      }
      const modelAgentLines: string[][] = [];
      for (const choice of [hostFromMachine, localFromMachine]) {
        const agent = agentOf(spotOf(), [[{ text: 'done' }]]);
        const profile = profileOf(choice.kind);
        await agent.go({ ...profile, sandbox: { ...profile.sandbox, ...choice } });
        modelAgentLines.push(kindLines(agent.run.lines, 'researcher'));
      }

      expect(codingAgentLines).toEqual([['developer: sandbox: host (the machine setting sandbox.kind)'], ["developer: sandbox: local (the profile's own sandbox.kind)"], [], []]);
      expect(modelAgentLines).toEqual([['researcher: sandbox: host (the machine setting sandbox.kind)'], []]);
    },
    AGENT_TEST_MS,
  );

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
    expect(agent.run.lines).toEqual(["researcher: sandbox: docker (the profile's own sandbox.kind)", `researcher: run refused: launch: ${reason}`]);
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
