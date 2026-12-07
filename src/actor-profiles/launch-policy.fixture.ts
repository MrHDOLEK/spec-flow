import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { claudeHome } from './claude-home.fixture.ts';
import type { LaunchPolicy } from './launch-plan.ts';
import type { ActorProfile } from '../core/process-engine/values/index.ts';
import { actorProfile, loadConfiguration } from '../run-configuration/run-configuration.ts';
import { COMMIT_CHECK, type PolicyPlace } from '../actor-callbacks/callback-run.fixture.ts';
import { startCommitRules } from '../actor-callbacks/commit-check.ts';
import { INSTALL_ROOT } from '../lib/install-root/index.ts';

export const TOOL_REPOSITORY = INSTALL_ROOT;

const PLUGINS = [
  { name: 'context7@claude-plugins-official', enabled: true },
  { name: 'drawio@drawio', enabled: true },
  { name: 'iso-24495-plain-language@iso-24495', enabled: true },
];

export function developerProfile(): ActorProfile {
  const { configuration } = loadConfiguration({ home: join(TOOL_REPOSITORY, 'no-home'), cwd: '/', env: {} });
  const profile = actorProfile(configuration, 'developer');
  return { ...profile, environment: [...profile.environment, 'STUB_LOG', 'STUB_MODE', 'STUB_CALL'], credentials: { sshKey: 'ACTOR_SSH_KEY' } };
}

export function skillsFolderOf(place: PolicyPlace): string {
  const folder = join(place.home, '.local', 'share', 'spec-run', 'apm');
  mkdirSync(join(folder, '.claude', 'skills'), { recursive: true });
  return folder;
}

export function launchPolicy(place: PolicyPlace, profile: () => ActorProfile = developerProfile): LaunchPolicy {
  return {
    profile: () => profile(),
    places: () => ({ '{tmp}': place.tmp, '{worktree}': place.worktree, '{git}': join(place.repository, '.git'), '{repository}': place.repository, '{notes}': place.notes }),
    removeTmp: () => {},
    home: place.home,
    claudeHome: claudeHome(PLUGINS),
    toolFolder: TOOL_REPOSITORY,
    skillsFolder: skillsFolderOf(place),
    secretSource: '1password',
    commits: startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }),
    permissionMinutes: 10,
    servers: {},
    languages: { owner: 'pl', record: 'en', knowledge: 'en' },
  };
}
