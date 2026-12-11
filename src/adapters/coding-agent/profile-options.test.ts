import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { claudeSecretFiles, decideCall, placedProfile, policyPaths } from '#processes/spec-flow/rules';
import { SYSTEM_CALL_FACTS } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { type PathPlaces, BROWSER_SERVER_NAME } from '#engine/values';
import { FLOW_SERVER_NAME, BOUNDARY_AS_ROOT } from '#processes/spec-flow/values';
import { ACTOR_NAMES, agentProfile, loadConfiguration } from '#adapters/settings-files';
import { claudeHome } from './claude-home.fixture.ts';
import { type ProfileLaunch, launchedProfileOptions } from './profile-options.fixture.ts';
import type { ProfileOptions } from './profile-options.ts';
import { INSTALL_ROOT } from '#lib/install-root';
import { specFlow } from '#processes/spec-flow/dsl';

const REPOSITORY = INSTALL_ROOT;
const FLOW_SERVER = createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] });
const PLACES: PathPlaces = {
  '{tmp}': '/tmp/zz',
  '{worktree}': '/work/repo-ZZ-1',
  '{git}': '/work/repo/.git',
  '{repository}': '/work/repo',
  '{notes}': '/notes/Manager',
};
const HOME = '/Users/someone';
const TOOL_FOLDER = '/tools/agents/workflow/spec-run';
const DEEP = '**';

function defaults() {
  return loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} }).configuration;
}

function launch(actor: (typeof ACTOR_NAMES)[number], home: string, extra: Partial<ProfileLaunch> = {}): ProfileLaunch {
  const profile = placedProfile(agentProfile(defaults(), actor), PLACES, HOME);
  return {
    profile,
    home: HOME,
    claudeHome: home,
    policyPaths: policyPaths(PLACES, join(HOME, '.config', 'spec-run'), TOOL_FOLDER),
    secretPaths: [...profile.sandbox.denyRead, join(HOME, '.config', 'spec-run'), join(HOME, '.local', 'state', 'spec-run')],
    flowServer: FLOW_SERVER,
    browserServer: createSdkMcpServer({ name: BROWSER_SERVER_NAME, tools: [] }),
    servers: {},
    ...extra,
  };
}

function options(outcome: ReturnType<typeof launchedProfileOptions>): ProfileOptions {
  if ('refused' in outcome) throw new Error(outcome.refused);
  return outcome.options;
}

const DEFAULT_PLUGINS = [
  { name: 'superpowers@claude-plugins-official', enabled: true, hooks: true },
  { name: 'context7@claude-plugins-official', enabled: true },
  { name: 'drawio@drawio', enabled: true },
  { name: 'iso-24495-plain-language@iso-24495', enabled: true },
  { name: 'simple-english@simple-english', enabled: false, hooks: true },
];

describe('profile', () => {
  it("profile: the options carry the tools, permissionMode default, strictMcpConfig with only the profile's servers, and the skills filter", () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const built = options(launchedProfileOptions(launch('architect', home)));
    expect(built.permissionMode).toBe('default');
    expect(built.tools).toEqual(expect.arrayContaining(['Read', 'Edit', 'Write', 'Bash', 'ToolSearch']));
    expect(built.tools).not.toContain('Agent');
    expect(built.strictMcpConfig).toBe(true);
    expect(Object.keys(built.mcpServers ?? {})).toEqual([FLOW_SERVER_NAME]);
    expect(built.skills).toEqual(['spec-flow', 'iso-24495-3', 'drawio']);
    expect(JSON.stringify({ ...built, mcpServers: undefined })).not.toMatch(/bypassPermissions|allowDangerouslySkipPermissions/);
  });

  it('profile: ask and auto never hand Claude Code a bypass, boundary does, and boundary refuses root', () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const shown = (built: ProfileOptions) => JSON.stringify({ ...built, mcpServers: undefined });
    const auto = options(launchedProfileOptions(launch('architect', home, { permissionMode: 'auto', machine: { uid: 501 } })));
    expect(auto.permissionMode).toBe('auto');
    expect(shown(auto)).not.toMatch(/bypassPermissions|allowDangerouslySkipPermissions/);
    const boundary = options(launchedProfileOptions(launch('architect', home, { permissionMode: 'boundary', machine: { uid: 501 } })));
    expect([boundary.permissionMode, boundary.allowDangerouslySkipPermissions]).toEqual(['bypassPermissions', true]);
    expect(launchedProfileOptions(launch('architect', home, { permissionMode: 'boundary', machine: { uid: 0 } }))).toEqual({ refused: BOUNDARY_AS_ROOT });
    expect(options(launchedProfileOptions(launch('architect', home, { permissionMode: 'auto', machine: { uid: 0 } }))).permissionMode).toBe('auto');
  });

  it('host: claude-code starts with the SDK sandbox off', () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const local = launch('architect', home);
    const host = { ...local, profile: { ...local.profile, sandbox: { ...local.profile.sandbox, kind: 'host' as const } } };

    const [hostSandbox, localSandbox] = [host, local].map((chosen) => options(launchedProfileOptions(chosen)).sandbox);

    expect(hostSandbox).toEqual({ enabled: false });
    expect(localSandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false });
  });

  it('profile: a mode that the definition does not list stops the start with the names of its modes', () => {
    const home = claudeHome(DEFAULT_PLUGINS);

    const outcome = launchedProfileOptions(launch('architect', home, { permissionMode: 'unlisted' }));

    expect(outcome).toEqual({ refused: `unlisted is no permission mode of spec-flow: use one of ${specFlow.permissions.map((mode) => mode.name).join(', ')}` });
  });

  it('profile: on the all-sources path the user, project and local settings load with hooks off, and every plugin not on the profile is turned off', () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const built = options(launchedProfileOptions(launch('architect', home)));
    expect(built.settingSources).toEqual(['user', 'project', 'local']);
    expect(built.settings).toMatchObject({ disableAllHooks: true });
    expect((built.settings as { enabledPlugins: Record<string, boolean> }).enabledPlugins).toEqual({
      'superpowers@claude-plugins-official': false,
      'context7@claude-plugins-official': false,
      'drawio@drawio': false,
      'iso-24495-plain-language@iso-24495': false,
    });
    expect(built.plugins).toBeUndefined();
  });

  it('profile: denies also in disallowedTools', () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const missing = ACTOR_NAMES.flatMap((actor) => {
      const built = options(launchedProfileOptions(launch(actor, home)));
      const managed = built.managedSettings as { permissions: { deny: string[] } };
      const profile = agentProfile(defaults(), actor);
      return profile.deny.filter((rule) => !built.disallowedTools?.includes(rule) || !managed.permissions.deny.includes(rule)).map((rule) => `${actor} ${rule}`);
    });
    expect(missing).toEqual([]);
  });

  it('profile: the secret paths are denied to Read, Edit and Write, and the policy paths to Edit and Write, in the managed rules', () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const deny = (options(launchedProfileOptions(launch('developer', home))).managedSettings as { permissions: { deny: string[] } }).permissions.deny;
    expect(deny).toEqual(
      expect.arrayContaining([
        `Read(/${HOME}/.ssh/${DEEP})`,
        `Read(/${HOME}/.config/spec-run/${DEEP})`,
        `Read(//notes/Manager/${DEEP})`,
        'Edit(//work/repo-ZZ-1/.spec-run.yaml)',
        `Write(//work/repo-ZZ-1/.claude/${DEEP})`,
        `Edit(/${TOOL_FOLDER}/${DEEP})`,
      ]),
    );
  });

  it('profile: a plugin or a server the run cannot find stops the start with its name', () => {
    const home = claudeHome([{ name: 'context7@claude-plugins-official', enabled: true }]);
    const plugged = { ...launch('architect', home).profile, plugins: ['context7@claude-plugins-official', 'drawio@drawio'] };
    expect(launchedProfileOptions({ ...launch('architect', home), profile: plugged })).toEqual({ refused: expect.stringContaining('drawio@drawio') });
    const profile = { ...launch('qa', home).profile, toolServers: [FLOW_SERVER_NAME, 'grafana'] };
    expect(launchedProfileOptions({ ...launch('qa', home), profile })).toEqual({ refused: expect.stringContaining('grafana') });
    const served = launchedProfileOptions({ ...launch('qa', home), profile, servers: { grafana: { type: 'http', url: 'https://grafana.example/mcp' } } });
    expect(Object.keys(options(served).mcpServers ?? {})).toEqual([FLOW_SERVER_NAME, 'grafana']);
  });

  it('profile: the path tokens and ~ are placed in the sandbox paths and the rules', () => {
    const profile = placedProfile({ ...agentProfile(defaults(), 'developer'), allow: [`Edit({worktree}/${DEEP})`] }, PLACES, HOME);
    expect(profile.sandbox.write).toEqual(['/work/repo-ZZ-1', '/work/repo/.git', '/tmp/zz']);
    expect(profile.sandbox.denyWrite).toEqual(['/work/repo/.git/config', '/work/repo/.git/hooks']);
    expect(profile.sandbox.denyRead).toEqual(expect.arrayContaining([`${HOME}/.ssh`, '/notes/Manager']));
    expect(profile.allow).toEqual([`Edit(//work/repo-ZZ-1/${DEEP})`]);
  });

  it('profile: placed path rules reach the CLI with two slashes, and Bash rules keep their text', () => {
    const base = agentProfile(defaults(), 'developer');
    const profile = placedProfile(
      { ...base, allow: [`Edit({worktree}/${DEEP})`, 'Bash(mkdir -p {tmp}/x)', `Read(~/notes/${DEEP})`], deny: [`Write({git}/${DEEP})`], ask: ['Edit(docs/a.md)'] },
      PLACES,
      HOME,
    );
    expect(profile.allow).toEqual([`Edit(//work/repo-ZZ-1/${DEEP})`, 'Bash(mkdir -p /tmp/zz/x)', `Read(~/notes/${DEEP})`]);
    expect(profile.deny).toEqual([`Write(//work/repo/.git/${DEEP})`]);
    expect(profile.ask).toEqual(['Edit(docs/a.md)']);
    const built = options(launchedProfileOptions(launch('developer', claudeHome(DEFAULT_PLUGINS))));
    const pathRules = [...(built.settings as { permissions: { allow: string[] } }).permissions.allow, ...(built.managedSettings as { permissions: { deny: string[] } }).permissions.deny].filter((rule) =>
      /^(Read|Edit|Write)\(\//.test(rule),
    );
    expect(pathRules.filter((rule) => !/^(Read|Edit|Write)\(\/\//.test(rule))).toEqual([]);
  });

  it('profile: the path denies are also in disallowedTools', () => {
    const built = options(launchedProfileOptions(launch('developer', claudeHome(DEFAULT_PLUGINS))));
    const managed = (built.managedSettings as { permissions: { deny: string[] } }).permissions.deny;
    expect(managed.filter((rule) => !built.disallowedTools?.includes(rule))).toEqual([]);
    expect(built.disallowedTools).toEqual(expect.arrayContaining([`Read(/${HOME}/.ssh/${DEEP})`, 'Edit(//work/repo/.git/local-only)']));
  });

  it('profile: the git folder parts that run code, the worktree .git file, the commit check and the Claude settings are policy paths', () => {
    const guarded = policyPaths(PLACES, join(HOME, '.config', 'spec-run'), TOOL_FOLDER);
    expect(guarded).toEqual(
      expect.arrayContaining([
        '/work/repo/.git/config',
        '/work/repo/.git/hooks',
        '/work/repo/.git/local-only',
        `/work/repo/.git/worktrees/${'*'}/config.worktree`,
        '/work/repo-ZZ-1/.git',
      ]),
    );
    const main = { ...PLACES, '{worktree}': '/work/repo' };
    expect(policyPaths(main, join(HOME, '.config', 'spec-run'), TOOL_FOLDER)).not.toContain('/work/repo/.git');
    expect(claudeSecretFiles('/Users/someone/.claude-mastra', HOME)).toEqual([
      '/Users/someone/.claude-mastra/settings.json',
      '/Users/someone/.claude-mastra/settings.local.json',
      '/Users/someone/.claude-mastra/.credentials.json',
      '/Users/someone/.claude-mastra/.claude.json',
      `${HOME}/.claude.json`,
    ]);
  });

  it('profile: a read place that holds a secret path stops the start', () => {
    const home = claudeHome(DEFAULT_PLUGINS);
    const base = launch('analyst', home);
    const profile = { ...base.profile, sandbox: { ...base.profile.sandbox, read: [...base.profile.sandbox.read, `${HOME}/.config`] } };
    expect(launchedProfileOptions({ ...base, profile })).toEqual({ refused: `the profile reads ${HOME}/.config, which holds the secret path ${HOME}/.config/gh` });
  });

  it('profile: the secret list holds the common credential files, and the callback refuses them', () => {
    const denyRead = agentProfile(defaults(), 'analyst').sandbox.denyRead;
    expect(denyRead).toEqual(
      expect.arrayContaining(['~/.claude.json', '~/.npmrc', '~/.netrc', '~/.aws', '~/.docker', '~/.kube', '~/.gnupg', '~/.config/op']),
    );
    const profile = placedProfile(agentProfile(defaults(), 'analyst'), PLACES, HOME);
    const policy = {
      cwd: PLACES['{worktree}'],
      home: HOME,
      allow: profile.allow,
      deny: profile.deny,
      ask: profile.ask,
      readPlaces: profile.sandbox.read,
      secretPaths: profile.sandbox.denyRead,
      policyPaths: policyPaths(PLACES, join(HOME, '.config', 'spec-run'), TOOL_FOLDER),
      domains: profile.sandbox.domains,
      commits: { check: '/no/check', script: undefined, body: false, trailers: false, noVerify: false },
      urlTargets: 'ask' as const,
      facts: SYSTEM_CALL_FACTS,
      programFolders: [],
    };
    for (const command of ['cat ~/.claude.json', `cat ${HOME}/.claude.json`, 'cat ~/.npmrc ~/.netrc ~/.aws/credentials', 'ls ~/.gnupg']) {
      expect(decideCall('Bash', { command }, policy).kind).toBe('refuse');
    }
  });
});
