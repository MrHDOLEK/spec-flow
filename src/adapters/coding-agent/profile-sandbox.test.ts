import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { type PathPlaces, BROWSER_SERVER_NAME } from '#engine/values';
import { FLOW_SERVER_NAME } from '#processes/spec-flow/values';
import { agentProfile, loadConfiguration, ACTOR_NAMES } from '#adapters/settings-files';
import { claudeSecretFiles, OUTSIDE_COMMANDS, placedProfile, policyPaths } from '#processes/spec-flow/rules';
import { claudeHome } from './claude-home.fixture.ts';
import { type ProfileLaunch, launchedProfileOptions } from './profile-options.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { INSTALL_ROOT } from '#lib/install-root';

const REPOSITORY = INSTALL_ROOT;
const PLACES: PathPlaces = {
  '{tmp}': '/tmp/zz',
  '{worktree}': '/work/repo-ZZ-1',
  '{git}': '/work/repo/.git',
  '{repository}': '/work/repo',
  '{notes}': '/notes/Manager',
};
const HOME = '/Users/someone';
const CLAUDE_HOME = claudeHome([
  { name: 'context7@claude-plugins-official', enabled: true },
  { name: 'iso-24495-plain-language@iso-24495', enabled: true },
  { name: 'drawio@drawio', enabled: true },
]);

const GIT_HOST = /(^|\.)(github\.com|githubusercontent\.com|gitlab\.com|bitbucket\.org|codeberg\.org|sr\.ht)$/;

function launchOf(actor: (typeof ACTOR_NAMES)[number], sshAgentSocket?: string, home = CLAUDE_HOME): ProfileLaunch {
  const configuration = loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} }).configuration;
  const profile = placedProfile(agentProfile(configuration, actor), PLACES, HOME);
  return {
    profile,
    home: HOME,
    claudeHome: home,
    policyPaths: [...policyPaths(PLACES, join(HOME, '.config', 'spec-run'), '/tools/spec-run'), '/tmp/check/commit-msg'],
    secretPaths: [...profile.sandbox.denyRead, join(HOME, '.config', 'spec-run'), join(HOME, '.local', 'state', 'spec-run'), ...claudeSecretFiles(CLAUDE_HOME, HOME)],
    flowServer: createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }),
    browserServer: createSdkMcpServer({ name: BROWSER_SERVER_NAME, tools: [] }),
    servers: {},
    sshAgentSocket,
  };
}

function sandboxOf(actor: (typeof ACTOR_NAMES)[number], sshAgentSocket?: string) {
  const outcome = launchedProfileOptions(launchOf(actor, sshAgentSocket));
  if ('refused' in outcome) throw new Error(outcome.refused);
  return outcome.options.sandbox;
}

describe('sandbox', { timeout: PROCESS_TEST_MS }, () => {
  it('sandbox: the whole home is closed to reads, and only the read places and the tool folders under it open again', () => {
    const sandbox = sandboxOf('developer');
    expect(sandbox?.filesystem?.denyRead).toEqual(expect.arrayContaining([HOME]));
    const reopened = sandbox?.filesystem?.allowRead ?? [];
    expect(reopened).toEqual(expect.arrayContaining(['/work/repo-ZZ-1', '/work/repo', '/tmp/zz', `${HOME}/.gitconfig`, `${HOME}/.nvm/versions`, `${CLAUDE_HOME}/shell-snapshots`]));
    const secrets = sandbox?.filesystem?.denyRead?.filter((path) => path !== HOME) ?? [];
    expect(reopened.filter((open) => secrets.some((secret) => secret === open || secret.startsWith(`${open}/`)))).toEqual([]);
    expect(sandbox?.filesystem?.denyRead).toEqual(expect.arrayContaining([`${CLAUDE_HOME}/settings.json`, `${HOME}/.claude.json`]));
  });

  it('sandbox: the git folder parts that run code and the worktree .git file are never writable', () => {
    expect(sandboxOf('developer')?.filesystem?.denyWrite).toEqual(
      expect.arrayContaining([
        '/work/repo/.git/local-only',
        `/work/repo/.git/worktrees/${'*'}/config.worktree`,
        `/work/repo/.git/worktrees/${'*'}/commondir`,
        '/work/repo-ZZ-1/.git',
        '/tmp/check/commit-msg',
      ]),
    );
  });

  it("sandbox: on, failing when unavailable, no unsandboxed commands, the profile's write and read paths with the tokens placed, and its hosts", () => {
    const sandbox = sandboxOf('developer');
    expect(sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: false });
    expect(sandbox?.filesystem?.allowWrite).toEqual(['/work/repo-ZZ-1', '/work/repo/.git', '/tmp/zz']);
    expect(sandbox?.filesystem?.allowRead).toEqual(expect.arrayContaining(['/work/repo-ZZ-1', '/work/repo', '/tmp/zz']));
    expect(sandbox?.network?.allowedDomains).toEqual(['registry.npmjs.org', 'context7.com']);
    expect(sandboxOf('analyst')?.filesystem?.allowWrite).toEqual(['/work/repo-ZZ-1/docs/specs']);
  });

  it('sandbox: the secret paths are never readable and the policy paths and git config never writable', () => {
    const sandbox = sandboxOf('developer');
    expect(sandbox?.filesystem?.denyRead).toEqual(
      expect.arrayContaining([`${HOME}/.config/spec-run`, `${HOME}/.ssh`, `${HOME}/.config/gh`, `${HOME}/.local/state/spec-run`, '/notes/Manager']),
    );
    expect(sandbox?.filesystem?.denyWrite).toEqual(
      expect.arrayContaining([
        '/work/repo/.git/config',
        '/work/repo/.git/hooks',
        `${HOME}/.config/spec-run`,
        '/tools/spec-run',
        '/work/repo-ZZ-1/.claude',
        '/work/repo-ZZ-1/.mcp.json',
        '/work/repo/.spec-run.yaml',
        '/notes/Manager',
      ]),
    );
  });

  it('sandbox: no profile reaches a git host, and git push, fetch, ls-remote and gh are the only commands outside it', () => {
    const reach = ACTOR_NAMES.map((actor) => {
      const sandbox = sandboxOf(actor);
      return { actor, hosts: (sandbox?.network?.allowedDomains ?? []).filter((host) => GIT_HOST.test(host)), excluded: sandbox?.excludedCommands, unsandboxed: sandbox?.allowUnsandboxedCommands };
    });
    expect(reach).toEqual(ACTOR_NAMES.map((actor) => ({ actor, hosts: [], excluded: ['git push *', 'git fetch *', 'git ls-remote *', 'gh *'], unsandboxed: false })));
    expect(sandboxOf('developer')?.excludedCommands).toEqual([...OUTSIDE_COMMANDS]);
  });

  it('sandbox: the public web entry stays out of the shell list, and the git hosts are denied in both forms', () => {
    const developer = launchOf('developer');
    const publicWeb = { ...developer, profile: { ...developer.profile, sandbox: { ...developer.profile.sandbox, domains: ['*', 'registry.npmjs.org'] } } };

    const outcome = launchedProfileOptions(publicWeb);

    const network = 'refused' in outcome ? undefined : outcome.options.sandbox?.network;
    expect({ allowed: network?.allowedDomains, denied: network?.deniedDomains }).toEqual({
      allowed: ['registry.npmjs.org'],
      denied: [
        'github.com',
        '*.github.com',
        'githubusercontent.com',
        '*.githubusercontent.com',
        'gitlab.com',
        '*.gitlab.com',
        'bitbucket.org',
        '*.bitbucket.org',
        'codeberg.org',
        '*.codeberg.org',
        'sr.ht',
        '*.sr.ht',
      ],
    });
  });

  it('sandbox: a profile or home settings that open a git host to the sandbox, or name their own excluded commands, stop the start', () => {
    const developer = launchOf('developer');
    const withHost = { ...developer, profile: { ...developer.profile, sandbox: { ...developer.profile.sandbox, domains: ['registry.npmjs.org', 'api.github.com'] } } };
    expect(launchedProfileOptions(withHost)).toEqual({ refused: expect.stringContaining('api.github.com') });
    const withFetch = { ...developer, profile: { ...developer.profile, allow: [...developer.profile.allow, 'WebFetch(domain:*.gitlab.com)'] } };
    expect(launchedProfileOptions(withFetch)).toEqual({ refused: expect.stringContaining('*.gitlab.com') });
    const homeExcluded = claudeHome([{ name: 'context7@claude-plugins-official', enabled: true }], { sandbox: { excludedCommands: ['curl *'] } });
    expect(launchedProfileOptions(launchOf('developer', undefined, homeExcluded))).toEqual({ refused: expect.stringContaining('sandbox.excludedCommands') });
    const homeHost = claudeHome([{ name: 'context7@claude-plugins-official', enabled: true }], { sandbox: { network: { allowedDomains: ['github.com'] } } });
    expect(launchedProfileOptions(launchOf('developer', undefined, homeHost))).toEqual({ refused: expect.stringContaining('github.com') });
    const homeFetch = claudeHome([{ name: 'context7@claude-plugins-official', enabled: true }], { permissions: { allow: ['WebFetch(domain:raw.githubusercontent.com)'] } });
    expect(launchedProfileOptions(launchOf('developer', undefined, homeFetch))).toEqual({ refused: expect.stringContaining('raw.githubusercontent.com') });
  });

  it('sandbox: a bare public web entry that opens the shell to every host stops the start', () => {
    const developer = launchOf('developer');
    const profileFetch = { ...developer, profile: { ...developer.profile, allow: [...developer.profile.allow, 'WebFetch(domain:*)'] } };
    const homeFetch = claudeHome([{ name: 'context7@claude-plugins-official', enabled: true }], { permissions: { allow: ['WebFetch(domain:*)'] } });
    const homeDomains = claudeHome([{ name: 'context7@claude-plugins-official', enabled: true }], { sandbox: { network: { allowedDomains: ['*'] } } });

    const outcomes = [launchedProfileOptions(profileFetch), launchedProfileOptions(launchOf('developer', undefined, homeFetch)), launchedProfileOptions(launchOf('developer', undefined, homeDomains))];

    const tail = "opens the sandbox to every host; to reach the public web with WebFetch only, put * in the actor's sandbox.domains";
    expect(outcomes).toEqual([
      { refused: `the profile's allow list: WebFetch(domain:*) ${tail}` },
      { refused: `the home settings' permissions.allow: WebFetch(domain:*) ${tail}` },
      { refused: `the home settings' sandbox.network.allowedDomains: * ${tail}` },
    ]);
  });

  it('sandbox: the public web entry in domains passes the start, and beside a git host it stops it', () => {
    const developer = launchOf('developer');
    const withDomains = (domains: string[]) => launchedProfileOptions({ ...developer, profile: { ...developer.profile, sandbox: { ...developer.profile.sandbox, domains } } });

    const outcomes = [withDomains(['*']), withDomains(['*', 'github.com']), withDomains(['*', 'github.com.'])];

    expect(outcomes.map((outcome) => ('refused' in outcome ? outcome.refused : 'passes'))).toEqual([
      'passes',
      'the profile opens the git host github.com to the sandbox; git and gh reach it only outside the sandbox',
      'the profile opens the git host github.com. to the sandbox; git and gh reach it only outside the sandbox',
    ]);
  });

  it('sandbox: ~/.cache, ~/.npm and ~/.nvm stay closed, and only the nix cache, the npm package cache and the node versions open again', () => {
    const reopened = sandboxOf('developer')?.filesystem?.allowRead ?? [];
    for (const closed of ['.cache', '.npm', '.nvm']) expect(reopened).not.toContain(join(HOME, closed));
    expect(reopened).toEqual(expect.arrayContaining([`${HOME}/.cache/nix`, `${HOME}/.npm/_cacache`, `${HOME}/.nvm/versions`]));
    expect(reopened.filter((path) => path.startsWith(`${HOME}/.cache/`) || path.startsWith(`${HOME}/.npm/`) || path.startsWith(`${HOME}/.nvm/`))).toEqual([
      `${HOME}/.nvm/versions`,
      `${HOME}/.npm/_cacache`,
      `${HOME}/.cache/nix`,
    ]);
  });

  it('sandbox: every profile denies a host outside its list without a prompt', () => {
    expect(ACTOR_NAMES.map((actor) => [actor, sandboxOf(actor)?.network?.strictAllowlist])).toEqual(ACTOR_NAMES.map((actor) => [actor, true]));
  });

  it('sandbox: nested git folders in the worktree and the submodule git folders are never writable', () => {
    expect(sandboxOf('developer')?.filesystem?.denyWrite).toEqual(expect.arrayContaining([`/work/repo-ZZ-1/${'**'}/.git`, '/work/repo/.git/modules']));
  });

  it("sandbox: the actor's own SSH agent socket is the only unix socket, and there is none without one", () => {
    expect(sandboxOf('developer', '/state/spec-run/ssh/ZZ-1-developer.sock')?.network?.allowUnixSockets).toEqual(['/state/spec-run/ssh/ZZ-1-developer.sock']);
    expect(sandboxOf('developer')?.network?.allowUnixSockets).toEqual([]);
    expect(sandboxOf('developer')?.network?.allowAllUnixSockets).toBeUndefined();
  });
});
