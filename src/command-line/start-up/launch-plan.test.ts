import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { decideCall } from '../../processes/spec-flow/rules/index.ts';
import { COMMIT_CHECK, policyPlace, SYSTEM_CALL_FACTS } from '../../adapters/call-target-facts/call-policy.fixture.ts';
import { startCommitRules } from '../../adapters/call-target-facts/index.ts';
import { FLOW_SERVER_NAME } from '../../processes/spec-flow/values/index.ts';
import { agentProfile, loadConfiguration } from '../../adapters/settings-files/index.ts';
import { claudeHome } from '../../adapters/coding-agent/claude-home.fixture.ts';
import { gitRead } from '../../adapters/version-history/index.ts';
import { INSTALL_ROOT } from '../../lib/install-root/index.ts';
import { planOptions } from '../../adapters/coding-agent/index.ts';
import { launchPlanner, type RunLaunchPolicy } from './launch-planner.ts';
import { wiringAdapters } from './wiring-adapters.ts';

const REPOSITORY = INSTALL_ROOT;

const ADAPTERS = await wiringAdapters();

function plannedClose(actor: 'close' | 'critic' | 'qa' | 'analyst' = 'close', prepare: (place: ReturnType<typeof policyPlace>) => void = () => {}) {
  const place = policyPlace();
  prepare(place);
  const { configuration } = loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} });
  const home = claudeHome(agentProfile(configuration, actor).plugins.map((name) => ({ name, enabled: true })));
  const policy: RunLaunchPolicy = {
    profile: () => agentProfile(configuration, actor),
    places: () => ({ '{tmp}': place.tmp, '{worktree}': place.worktree, '{git}': join(place.repository, '.git'), '{repository}': place.repository, '{notes}': place.notes }),
    removeTmp: () => {},
    home: place.home,
    claudeHome: home,
    toolFolder: REPOSITORY,
    skillsFolder: join(place.home, '.local', 'share', 'spec-run', 'apm'),
    secretSource: '1password',
    commits: startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }),
    permissionMinutes: 10,
    servers: {},
    languages: configuration.language,
    facts: SYSTEM_CALL_FACTS,
    planner: launchPlanner(ADAPTERS),
  };
  const step = actor === 'critic' ? { specId: 'ZZ-1', owner: 'developer', noteActor: 'developer', role: 'critic' as const, cwd: place.worktree } : { specId: 'ZZ-1', owner: actor, noteActor: actor, role: actor === 'close' ? ('close' as const) : ('actor' as const), cwd: place.worktree };
  const plan = policy.planner.plan(policy, step, { profile: policy.planner.profile(policy, step) });
  if ('refused' in plan) throw new Error(plan.refused);
  return { place, home, plan, options: planOptions(plan, createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }), policy.servers) };
}

describe('profile: launch plan', () => {
  it('profile: launch plan: an Edit of the commit check is refused, and its path is a policy path', () => {
    const { plan, options } = plannedClose();
    expect(plan.callPolicy.policyPaths).toContain(COMMIT_CHECK);
    expect(decideCall('Edit', { file_path: COMMIT_CHECK, old_string: 'a', new_string: 'b' }, plan.callPolicy)).toMatchObject({ kind: 'refuse' });
    expect(options.sandbox?.filesystem?.denyWrite).toContain(COMMIT_CHECK);
  });

  it("profile: launch plan: the Claude home's settings and ~/.claude.json are secret and policy paths", () => {
    const { place, home, plan } = plannedClose();
    for (const file of [join(home, 'settings.json'), join(home, 'settings.local.json'), join(place.home, '.claude.json')]) {
      expect(plan.callPolicy.secretPaths).toContain(file);
      expect(plan.callPolicy.policyPaths).toContain(file);
      expect(decideCall('Read', { file_path: file }, plan.callPolicy).kind).toBe('refuse');
    }
  });

  it('profile: launch plan: the global git hooks folder is a policy path, written nowhere in the sandbox', () => {
    const hooks = (place: ReturnType<typeof policyPlace>) => join(place.tmp, 'global-hooks');
    let folder = '';
    const { plan, options } = plannedClose('close', (place) => {
      folder = hooks(place);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(place.home, '.gitconfig'), `[core]\n\thooksPath = ${folder}\n`);
    });
    expect(plan.callPolicy.policyPaths).toContain(folder);
    expect(options.sandbox?.filesystem?.denyWrite).toContain(folder);
  });

  it('profile: launch plan: a URL target asks a building role and is refused for qa and the critic', () => {
    expect(plannedClose('close').plan.callPolicy.urlTargets).toBe('ask');
    expect(plannedClose('critic').plan.callPolicy.urlTargets).toBe('refuse');
    expect(plannedClose('qa').plan.callPolicy.urlTargets).toBe('refuse');
  });

  it('profile: launch plan: a skill the profile lists passes as the SDK sends it, and an unlisted skill asks', () => {
    const { plan, options } = plannedClose('analyst');
    expect(options.skills).toContain('spec-flow');
    expect(decideCall('Skill', { skill: 'spec-flow' }, plan.callPolicy).kind).toBe('pass');
    expect(decideCall('Skill', { skill: 'writing-commits-and-prs' }, plan.callPolicy).kind).toBe('ask');
  });

  it('profile: launch plan: a skill rule ending in :* passes every skill of that plugin and no other', () => {
    const { plan } = plannedClose('analyst');
    const policy = { ...plan.callPolicy, allow: [...plan.callPolicy.allow, 'Skill(superpowers:*)'] };
    expect(decideCall('Skill', { skill: 'superpowers:brainstorming' }, policy).kind).toBe('pass');
    expect(decideCall('Skill', { skill: 'superpowersx:brainstorming' }, policy).kind).toBe('ask');
  });

  it("profile: launch plan: the run's own git reads do not run a planted fsmonitor or hook", () => {
    const repository = mkdtempSync(join(tmpdir(), 'spec-run-planted-'));
    const marker = join(repository, 'ran');
    const planted = join(repository, 'planted.sh');
    writeFileSync(planted, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
    chmodSync(planted, 0o755);
    execFileSync('git', ['init', '-q', repository]);
    execFileSync('git', ['-C', repository, 'config', 'core.fsmonitor', planted]);
    mkdirSync(join(repository, 'docs'));
    expect(gitRead(repository, ['status', '--porcelain'])).toBeDefined();
    expect(existsSync(marker)).toBe(false);
    expect(gitRead(join(repository, 'docs'), ['rev-parse', '--show-toplevel'])).toMatch(/spec-run-planted-/);
    execFileSync('git', ['-C', repository, 'status', '--porcelain'], { stdio: 'ignore' });
    expect(existsSync(marker)).toBe(true);
  });
});
