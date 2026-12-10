import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { claudeHome } from './claude-home.fixture.ts';
import type { AgentProfile } from '#engine/values';
import { agentProfile, loadConfiguration } from '#adapters/settings-files';
import { COMMIT_CHECK, type PolicyPlace, SYSTEM_CALL_FACTS } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { startCommitRules } from '#adapters/call-target-facts';
import { INSTALL_ROOT } from '#lib/install-root';
import { type BrowserServer, browserProfileFolder, browserServer, listsEvaluate } from '#adapters/agent-browser';
import { launchGitFacts } from '#adapters/version-history';
import { actorSystemPrompt } from '#adapters/prompt-files';
import { specFlow } from '#processes/spec-flow/dsl';
import { type LaunchPolicy, launchPlannerOf } from '#processes/spec-flow/io';
import { claudeHomeFacts, heldSkills, repositorySettingsFacts } from './index.ts';

type BrowserConfig = BrowserServer['config'];

export type RunLaunchPolicy = LaunchPolicy<BrowserConfig>;

const launchPlanner = launchPlannerOf<BrowserConfig>({
  definition: specFlow,
  machine: () => ({ uid: process.getuid?.() }),
  facts: (policy, step, places, plugins) => {
    const git = launchGitFacts(step.cwd, policy.home);
    return {
      ...git,
      repositorySettings: repositorySettingsFacts([git.worktree, places['{repository}']]),
      claudeHome: claudeHomeFacts(policy.claudeHome, plugins),
      heldSkills: heldSkills(policy.skillsFolder, policy.claudeHome),
    };
  },
  systemPrompt: (profile, languages) => actorSystemPrompt(profile, languages).prompt,
  browser: (policy, step, planned) =>
    planned.servesBrowser
      ? browserServer({
          hosts: planned.profile.browser.hosts,
          profileFolder: browserProfileFolder(join(policy.home, '.local', 'state', 'spec-run'), step.specId),
          evaluate: listsEvaluate([...planned.profile.tools, ...planned.profile.allow]),
        })
      : undefined,
});

export const TOOL_REPOSITORY = INSTALL_ROOT;

const PLUGINS = [
  { name: 'context7@claude-plugins-official', enabled: true },
  { name: 'drawio@drawio', enabled: true },
  { name: 'iso-24495-plain-language@iso-24495', enabled: true },
];

export function developerProfile(): AgentProfile {
  const { configuration } = loadConfiguration({ home: join(TOOL_REPOSITORY, 'no-home'), cwd: '/', env: {} });
  const profile = agentProfile(configuration, 'developer');
  return { ...profile, environment: [...profile.environment, 'STUB_LOG', 'STUB_MODE', 'STUB_CALL', 'STUB_TOOL', 'STUB_TEXT', 'STUB_INPUT', 'STUB_REPLAY'], credentials: { sshKey: 'ACTOR_SSH_KEY' } };
}

export function skillsFolderOf(place: PolicyPlace): string {
  const folder = join(place.home, '.local', 'share', 'spec-run', 'apm');
  mkdirSync(join(folder, '.claude', 'skills'), { recursive: true });
  return folder;
}

export function launchPolicy(place: PolicyPlace, profile: () => AgentProfile = developerProfile): RunLaunchPolicy {
  return {
    profile: () => profile(),
    places: () => ({ '{tmp}': place.tmp, '{worktree}': place.worktree, '{git}': join(place.repository, '.git'), '{repository}': place.repository, '{notes}': place.notes }),
    removeTmp: () => {},
    home: place.home,
    claudeHome: claudeHome(PLUGINS),
    toolFolder: TOOL_REPOSITORY,
    skillsFolder: skillsFolderOf(place),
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
    languages: { owner: 'pl', record: 'en', knowledge: 'en' },
    facts: SYSTEM_CALL_FACTS,
    planner: launchPlanner,
  };
}
