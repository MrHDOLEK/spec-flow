import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { decideCall } from '#processes/spec-flow/rules';
import { COMMIT_CHECK, policyPlace, SYSTEM_CALL_FACTS } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { startCommitRules } from '#adapters/call-target-facts';
import { dockerOnRunner, FLOW_SERVER_NAME, HOST_AS_ROOT } from '#processes/spec-flow/values';
import { research } from '#processes/research/dsl';
import { BROWSING_ROLE, MODEL_RUNNER, RESEARCH_ROLES, RESEARCH_RUNNERS } from '#processes/research/api';
import type { AgentProfile, MachineFacts } from '#engine/values';
import { agentProfile, loadConfiguration } from '#adapters/settings-files';
import { claudeHome } from '#adapters/coding-agent/claude-home.fixture.ts';
import { CARRIED_SKILLS, skillsIn } from '#adapters/coding-agent/held-skills.fixture.ts';
import { standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import { gitRead } from '#adapters/version-history';
import { INSTALL_ROOT } from '#lib/install-root';
import { launchCallbacks, planOptions } from '#adapters/coding-agent';
import { callbackRun } from '#processes/spec-flow/operators/callback-run.fixture.ts';
import { specFlow } from '#processes/spec-flow/dsl';
import type { ModeName } from '#engine/values';
import { launchPlanner, type RunLaunchPolicy } from './launch-planner.ts';
import { runLaunchPolicy } from './run-launch-policy.ts';
import { wiringAdapters } from './wiring-adapters.ts';
import { researchProfiles } from './research-launch.ts';

const REPOSITORY = INSTALL_ROOT;

const ADAPTERS = await wiringAdapters();

type Configuration = ReturnType<typeof loadConfiguration>['configuration'];

type Planned = { profile: AgentProfile; configuration: Configuration; planner?: RunLaunchPolicy['planner'] | undefined; machine?: MachineFacts | undefined; role?: 'actor' | 'critic' | 'close' };

function plannedLaunch({ profile, configuration, planner = launchPlanner(ADAPTERS, {}), machine, role = 'actor' }: Planned, prepare: (place: ReturnType<typeof policyPlace>) => void = () => {}) {
  const place = policyPlace();
  prepare(place);
  const home = claudeHome(profile.plugins.map((name) => ({ name, enabled: true })));
  const policy: RunLaunchPolicy = {
    profile: () => profile,
    places: () => ({ '{tmp}': place.tmp, '{worktree}': place.worktree, '{git}': join(place.repository, '.git'), '{repository}': place.repository, '{notes}': place.notes }),
    removeTmp: () => {},
    home: place.home,
    claudeHome: home,
    toolFolder: REPOSITORY,
    skillsFolder: join(place.home, '.local', 'share', 'spec-run', 'apm'),
    configurationRoot: join(place.home, '.config'),
    configurationFolder: join(place.home, '.config', 'spec-run'),
    stateFolder: join(place.home, '.local', 'state', 'spec-run'),
    toolFolders: [],
    secretFolders: [],
    programFolders: [],
    secretSource: '1password',
    commits: startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }),
    permissionMinutes: 10,
    servers: {},
    languages: configuration.language,
    facts: SYSTEM_CALL_FACTS,
    planner,
  };
  const step = role === 'critic' ? { specId: 'ZZ-1', owner: 'developer', noteActor: 'developer', role, cwd: place.worktree } : { specId: 'ZZ-1', owner: profile.name, noteActor: profile.name, role, cwd: place.worktree };
  const plan = policy.planner.plan(policy, step, { profile: policy.planner.profile(policy, step), ...(machine === undefined ? {} : { machine }) });
  return { place, home, policy, plan };
}

function plannedClose(actor: 'close' | 'critic' | 'qa' | 'analyst' = 'close', prepare: (place: ReturnType<typeof policyPlace>) => void = () => {}) {
  const { configuration } = loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} });
  const role = actor === 'critic' ? 'critic' : actor === 'close' ? 'close' : 'actor';
  const { place, home, policy, plan } = plannedLaunch({ profile: agentProfile(configuration, actor), configuration, role }, prepare);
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

  it("profile: launch plan: the account home's .credentials.json and .claude.json are secret to Read", () => {
    const { home, plan } = plannedClose();

    const verdicts = ['.credentials.json', '.claude.json'].map((name) => `${name} ${decideCall('Read', { file_path: join(home, name) }, plan.callPolicy).kind}`);

    expect(verdicts).toEqual(['.credentials.json refuse', '.claude.json refuse']);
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

const RESEARCH_NAMES = { runners: RESEARCH_RUNNERS, roles: RESEARCH_ROLES, modelRunner: MODEL_RUNNER, browsingRole: BROWSING_ROLE };

function userConfiguration(userText: string): Configuration {
  return loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} }, { userText }).configuration;
}

function refusalOf(planned: Planned): string | undefined {
  const { plan } = plannedLaunch(planned);
  return 'refused' in plan ? plan.refused : undefined;
}

describe('sandbox kind: launch refusals', () => {
  it('host: refuses as root or under sudo before the first turn', () => {
    const configuration = userConfiguration('sandbox:\n  kind: host\n');
    const developer = agentProfile(configuration, 'developer');
    const researchPlanner = launchPlanner(ADAPTERS, {}, { definition: research, systemPrompt: () => '', browserFolder: () => undefined });
    const launches = [
      { profile: developer, configuration },
      { profile: { ...developer, runner: 'mastra-agent' as const }, configuration },
      ...researchProfiles(configuration, RESEARCH_NAMES).map(({ profile }) => ({ profile, configuration, planner: researchPlanner })),
    ];

    const refusals = launches.map((launch) => [{ uid: 0 }, { uid: 501, sudoUser: 'owner' }, { uid: 501 }].map((machine) => refusalOf({ ...launch, machine })));
    const underSudo = refusalOf({ profile: developer, configuration, planner: launchPlanner(ADAPTERS, { SUDO_USER: 'owner' }) });

    expect(refusals).toEqual(launches.map(() => [HOST_AS_ROOT, HOST_AS_ROOT, undefined]));
    expect(underSudo).toBe(HOST_AS_ROOT);
  });

  it('sandbox kind: docker on claude-code refuses before the first turn', () => {
    const configuration = userConfiguration('actors:\n  developer:\n    sandbox:\n      kind: docker\n');
    const developer = agentProfile(configuration, 'developer');

    const refusals = [developer, { ...developer, runner: 'mastra-agent' as const }].map((profile) => refusalOf({ profile, configuration, machine: { uid: 501 } }));

    expect(refusals).toEqual([dockerOnRunner('developer', 'claude-code'), undefined]);
    expect(refusals[0]).toMatch(/developer.*claude-code/);
  });
});

const OUTSIDE_FILE = 'sf4-outside.txt';

function withRules(profile: AgentProfile, kind: AgentProfile['sandbox']['kind'], allow: readonly string[], deny: readonly string[] = []): AgentProfile {
  return { ...profile, allow: [...profile.allow, ...allow], deny: [...profile.deny, ...deny], sandbox: { ...profile.sandbox, kind } };
}

function linkedHome(place: ReturnType<typeof policyPlace>) {
  symlinkSync(place.home, join(place.worktree, 'link'));
}

function plannedCalls(profile: AgentProfile, configuration: Configuration) {
  const { place, plan } = plannedLaunch({ profile, configuration, machine: { uid: 501 } }, linkedHome);
  if ('refused' in plan) throw new Error(plan.refused);
  return { place, plan };
}

async function ownerSees(plan: { calls: Parameters<typeof launchCallbacks>[0]['policy'] }, mode: ModeName, tool: string, input: Record<string, unknown>): Promise<string> {
  const run = callbackRun('allow');
  const callbacks = launchCallbacks({ run, step: { owner: 'developer', noteActor: 'developer', role: 'actor', step: 'work' }, policy: plan.calls, sessionId: () => 's-1', permissionMinutes: 10, mode, definition: specFlow, written: () => [] });
  const pre = callbacks.hooks.PreToolUse?.[0]?.hooks[0];
  if (pre === undefined) throw new Error('no PreToolUse callback');
  const output = await pre({ session_id: 's-1', transcript_path: '/tmp/t.jsonl', cwd: '/tmp', tool_use_id: 'toolu-1', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input }, 'toolu-1', { signal: new AbortController().signal });
  const decision = (output as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'none';
  return run.lines.some((line) => line.includes('permission asked')) ? `${decision} asked` : decision;
}

describe('sandbox kind: host write guard', () => {
  it("host: a write tool outside the run's folder asks the owner in every mode", async () => {
    const configuration = userConfiguration('sandbox:\n  kind: host\n');
    const { place, plan } = plannedCalls(withRules(agentProfile(configuration, 'developer'), 'host', ['Write(~/**)']), configuration);
    const writes = [
      ['Write', { file_path: join(place.home, OUTSIDE_FILE), content: 'x' }],
      ['Write', { file_path: join(place.worktree, 'link', OUTSIDE_FILE), content: 'x' }],
    ] as const;

    const seen: string[] = [];
    for (const mode of ['ask', 'auto', 'boundary'] as const) for (const [tool, input] of writes) seen.push(await ownerSees(plan, mode, tool, input));

    expect(decideCall('Write', writes[0][1], plan.callPolicy)).toEqual({ kind: 'ask', source: 'rule' });
    expect(seen).toEqual(Array(6).fill('allow asked'));
  });

  it("host: a write inside the run's folder keeps the allow list verdict", () => {
    const configuration = userConfiguration('sandbox:\n  kind: host\n');
    const developer = agentProfile(configuration, 'developer');
    const verdicts = (['host', 'local'] as const).map((kind) => {
      const { place, plan } = plannedCalls(withRules(developer, kind, ['Edit({worktree}/**)']), configuration);
      return [decideCall('Edit', { file_path: join(place.worktree, 'src', 'a.ts'), old_string: 'a', new_string: 'b' }, plan.callPolicy), decideCall('Write', { file_path: join(place.home, OUTSIDE_FILE), content: 'x' }, plan.callPolicy), plan.callPolicy.host] as const;
    });

    expect(verdicts.map(([inside]) => inside)).toEqual([{ kind: 'pass' }, { kind: 'pass' }]);
    expect(verdicts[1]).toEqual([{ kind: 'pass' }, { kind: 'ask', source: 'unlisted' }, undefined]);
  });

  it('host: deny, denyRead and denyWrite still refuse', () => {
    const repository = mkdtempSync(join(tmpdir(), 'spec-run-host-deny-'));
    mkdirSync(join(repository, '.git'));
    writeFileSync(join(repository, '.spec-run.yaml'), 'actors:\n  developer:\n    sandbox:\n      denyWrite:\n        - "{worktree}/vendor"\n');
    const configuration = loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: repository, env: {} }, { userText: 'sandbox:\n  kind: host\n' }).configuration;
    const { place, plan } = plannedCalls(withRules(agentProfile(configuration, 'developer'), 'host', ['Write({worktree}/**)', 'Edit({worktree}/**)', 'Read(~/**)'], ['Write({worktree}/denied.txt)']), configuration);
    mkdirSync(join(place.worktree, 'vendor'));
    symlinkSync(join(place.worktree, 'vendor'), join(place.worktree, 'linked'));

    const verdicts = [
      decideCall('Write', { file_path: join(place.worktree, 'denied.txt'), content: 'x' }, plan.callPolicy),
      decideCall('Read', { file_path: join(place.home, '.ssh', 'id_ed25519') }, plan.callPolicy),
      decideCall('Edit', { file_path: join(place.worktree, 'vendor', 'a.ts'), old_string: 'a', new_string: 'b' }, plan.callPolicy),
      decideCall('Edit', { file_path: join(place.worktree, 'linked', 'a.ts'), old_string: 'a', new_string: 'b' }, plan.callPolicy),
    ];

    expect(verdicts.map((verdict) => verdict.kind)).toEqual(['refuse', 'refuse', 'refuse', 'refuse']);
    expect(verdicts.slice(2)).toEqual(Array(2).fill(expect.objectContaining({ kind: 'refuse', reason: expect.stringContaining(`a denyWrite path: ${join(place.worktree, 'vendor')}`) })));
  });
});

function placesText(home: string, secretFolders: readonly string[] = [join(home, 'secrets')]): string {
  return standInPlacesText(home, join(home, 'notes')).replace(/ {2}secretFolders: .*\n/, `  secretFolders: ${JSON.stringify(secretFolders)}\n`);
}

function deniedPaths(env: Record<string, string>, place: ReturnType<typeof policyPlace>, secretFolders?: readonly string[]) {
  const loaded = (layer: Record<string, string>) => loadConfiguration({ home: place.home, cwd: '/', env: layer }, { userText: placesText(place.home, secretFolders) }).configuration;
  const plugins = [...new Set(agentProfile(loaded(env), 'developer').plugins)];
  const placed = { ...env, HOME: place.home, SPEC_RUN_CLAUDE_HOME: claudeHome(plugins.map((name) => ({ name, enabled: true }))) };
  const built = runLaunchPolicy({ configuration: loaded(placed), env: placed, home: place.home, repository: REPOSITORY }, ADAPTERS);
  const policy: RunLaunchPolicy = { ...built, places: () => ({ '{tmp}': place.tmp, '{worktree}': place.worktree, '{git}': join(place.repository, '.git'), '{repository}': place.repository, '{notes}': place.notes }) };
  const step = { specId: 'ZZ-1', owner: 'developer', noteActor: 'developer', role: 'actor' as const, cwd: place.worktree };
  const plan = policy.planner.plan(policy, step, { profile: policy.planner.profile(policy, step) });
  if ('refused' in plan) throw new Error(plan.refused);
  return { secret: plan.callPolicy.secretPaths, guarded: plan.callPolicy.policyPaths, denies: plan.options.denies };
}

describe('launch plan: moved configuration and state folders stay denied', () => {
  it('denies the tool folders under the XDG roots, and op and gh under the moved configuration root', () => {
    const place = policyPlace();
    const moved = mkdtempSync(join(tmpdir(), 'spec-run-moved-'));
    const [config, state] = [join(moved, 'c'), join(moved, 's')];

    const denied = deniedPaths({ XDG_CONFIG_HOME: config, XDG_STATE_HOME: state }, place);

    expect(denied.secret).toEqual(expect.arrayContaining([join(config, 'spec-run'), join(state, 'spec-run'), join(config, 'op'), join(config, 'gh'), join(place.home, '.config', 'op')]));
    expect(denied.guarded).toContain(join(config, 'spec-run'));
  });

  it('denies the default configuration and state folders of the tool when the XDG roots move them', () => {
    const place = policyPlace();
    const moved = mkdtempSync(join(tmpdir(), 'spec-run-moved-'));

    const denied = deniedPaths({ XDG_CONFIG_HOME: join(moved, 'c'), XDG_STATE_HOME: join(moved, 's') }, place);

    const everything = (folder: string) => `Read(/${join(folder, '**')})`;
    expect(denied.denies).toEqual(expect.arrayContaining([everything(join(place.home, '.local', 'state', 'spec-run')), everything(join(place.home, '.config', 'spec-run'))]));
  });

  it('denies a secret folder under ~/.config also under the moved configuration root', () => {
    const place = policyPlace();
    const config = join(mkdtempSync(join(tmpdir(), 'spec-run-moved-')), 'c');

    const denied = deniedPaths({ XDG_CONFIG_HOME: config }, place, ['~/.config/1Password']);

    expect(denied.secret).toEqual(expect.arrayContaining([join(place.home, '.config', '1Password'), join(config, '1Password')]));
  });

  it('denies the tool folders under the home with no XDG variable set', () => {
    const place = policyPlace();

    const denied = deniedPaths({}, place);

    expect(denied.secret).toEqual(expect.arrayContaining([join(place.home, '.config', 'spec-run'), join(place.home, '.local', 'state', 'spec-run')]));
    expect(denied.guarded).toContain(join(place.home, '.config', 'spec-run'));
  });
});

describe('machine places: secret folders on each system', () => {
  const TABLE_MARKS: Record<string, string> = { '{configuration}': '~/.config', '{windows-local-app-data}': '~/windows/AppData/Local' };
  const PLACES_TABLE = parse(readFileSync(join(REPOSITORY, 'config', 'machine-places.yaml'), 'utf8')) as Record<string, { secretFolders: string[] }>;

  function tableSecretFolders(system: string): string[] {
    return (PLACES_TABLE[system]?.secretFolders ?? []).map((path) => Object.entries(TABLE_MARKS).reduce((placed, [mark, folder]) => placed.replace(mark, folder), path));
  }

  it.each(['macos', 'linux', 'wsl'])('denies the 1Password data of %s that the install table names', (system) => {
    const place = policyPlace();
    const folders = tableSecretFolders(system);

    const denied = deniedPaths({}, place, folders);

    const expected = folders.map((folder) => join(place.home, folder.slice(2)));
    expect({ named: expected.some((path) => /1password/i.test(path)), undenied: expected.filter((path) => !denied.secret.includes(path)) }).toEqual({ named: true, undenied: [] });
  });

  it('keeps no 1Password folder of one system in the defaults', () => {
    const place = policyPlace();

    const denied = deniedPaths({}, place, []);

    expect(denied.secret.filter((path) => path.includes('1password') || path.includes('1Password'))).toEqual([]);
  });
});

const LAUNCH_ROLES: Record<string, 'actor' | 'critic' | 'close'> = { critic: 'critic', close: 'close' };

function launchWithNoPlugin(actor: string, chosen: (profile: AgentProfile) => AgentProfile = (profile) => profile, claude = claudeHome([], {}, [])) {
  const place = policyPlace();
  skillsIn(join(place.home, '.local', 'share', 'spec-run', 'apm', '.claude', 'skills'));
  const env = { HOME: place.home, SPEC_RUN_CLAUDE_HOME: claude };
  const configuration = loadConfiguration({ home: place.home, cwd: '/', env }, { userText: placesText(place.home) }).configuration;
  const built = runLaunchPolicy({ configuration, env, home: place.home, repository: REPOSITORY }, ADAPTERS);
  const policy: RunLaunchPolicy = { ...built, places: () => ({ '{tmp}': place.tmp, '{worktree}': place.worktree, '{git}': join(place.repository, '.git'), '{repository}': place.repository, '{notes}': place.notes }) };
  const role = LAUNCH_ROLES[actor] ?? 'actor';
  const owner = role === 'critic' ? 'developer' : actor;
  const step = { specId: 'ZZ-1', owner, noteActor: owner, role, cwd: place.worktree };
  const profile = chosen(policy.planner.profile(policy, step));
  return { profile, plan: policy.planner.plan(policy, step, { profile }), servers: policy.servers };
}

describe('carried skills: each actor launches with every skill of its profile over a Claude home with no plugin', () => {
  it.each(Object.keys(userConfiguration('').actors))('%s', (actor) => {
    const { profile, plan, servers } = launchWithNoPlugin(actor);

    const refused = 'refused' in plan ? plan.refused : undefined;
    const skills = 'refused' in plan ? [] : planOptions(plan, createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }), servers).skills;

    expect({ refused, plugins: profile.plugins, skills, uncarried: profile.skills.filter((skill) => !CARRIED_SKILLS.includes(skill)) }).toEqual({
      refused: undefined,
      plugins: [],
      skills: profile.skills,
      uncarried: [],
    });
  });
});

describe('launch plan: a skill that no folder holds refuses', () => {
  it('names each skill that neither the skills folders nor a plugin of the profile holds, in one line that names spec-run install', () => {
    const claude = claudeHome([], {}, ['personal-skill']);
    const wanted = ['spec-flow', 'personal-skill', 'nowhere-skill', 'superpowers:brainstorming'];

    const { plan } = launchWithNoPlugin('analyst', (profile) => ({ ...profile, skills: wanted }), claude);

    expect('refused' in plan ? plan.refused : undefined).toBe(
      'the profile names the skill nowhere-skill, superpowers:brainstorming, which no skills folder and no plugin of the profile holds: run spec-run install',
    );
  });
});
