import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { CallPolicy, UrlTargets } from '../actor-callbacks/call-decision.ts';
import type { CommitRules } from '../actor-callbacks/commit-check.ts';
import { skillRule } from '../actor-callbacks/permission-rules.ts';
import { type BrowserServer, browserProfileFolder, browserServer, listsEvaluate } from '../actor-browser/browser-server.ts';
import type { ActorProfile, PathPlaces } from '../flow-contracts/actor-profile.ts';
import type { ActorRole } from '../flow-contracts/actor-server.ts';
import { BROWSER_SERVER_NAME } from '../flow-contracts/browser-server.ts';
import type { LanguageSettings } from '../flow-contracts/owner-language.ts';
import type { PermissionMode } from '../flow-contracts/permission-modes.ts';
import { gitHookPlaces } from './git-hook-places.ts';
import { gitRead } from '../actor-callbacks/git-read.ts';
import { type ProfileOptions, profileOptions } from './profile-options.ts';
import { claudeSecretFiles, placedProfile, policyPaths } from './profile-places.ts';
import { fileSourceRefusal, repositorySettingsRefusal, type SecretSourceKind } from './repository-settings.ts';

export type ProfileStep = { specId: string; owner: string; noteActor: string; role: ActorRole; cwd: string };

export type ProfileChoice = { actor: string; slice?: string };

export type LaunchPolicy = {
  profile(choice: ProfileChoice): ActorProfile;
  places(step: ProfileStep): PathPlaces;
  removeTmp(specId: string): void;
  home: string;
  claudeHome: string;
  toolFolder: string;
  skillsFolder: string;
  secretSource: SecretSourceKind;
  commits: CommitRules;
  permissionMinutes: number;
  servers: Readonly<Record<string, McpServerConfig>>;
  languages: LanguageSettings;
};

export type LaunchPlan = {
  profile: ActorProfile;
  options: ProfileOptions;
  callPolicy: CallPolicy;
  sshAgentSocket: string | undefined;
  browser?: BrowserServer | undefined;
};

const ROLE_PROFILES: Partial<Record<ActorRole, string>> = { critic: 'critic', close: 'close', postmortem: 'postmortem' };
const NAMED_REMOTES_ONLY = new Set(['qa', 'critic']);

export function urlTargetsOf(actor: string): UrlTargets {
  return NAMED_REMOTES_ONLY.has(actor) ? 'refuse' : 'ask';
}

export function profileChoice(step: Pick<ProfileStep, 'owner' | 'noteActor' | 'role'>): ProfileChoice {
  if (step.role === 'slice') return { actor: step.noteActor, slice: step.owner };
  return { actor: ROLE_PROFILES[step.role] ?? step.noteActor };
}

export function stepProfile(policy: LaunchPolicy, step: ProfileStep): ActorProfile {
  return placedProfile(policy.profile(profileChoice(step)), policy.places(step), policy.home);
}

function stepBrowser(policy: LaunchPolicy, step: ProfileStep, profile: ActorProfile): BrowserServer | undefined {
  if (!profile.mcpServers.includes(BROWSER_SERVER_NAME)) return undefined;
  return browserServer({
    hosts: profile.browser.hosts,
    profileFolder: browserProfileFolder(policy.home, step.specId),
    evaluate: listsEvaluate([...profile.tools, ...profile.allow]),
  });
}

export type PlanInput = { profile: ActorProfile; flowServer: McpServerConfig; sshAgentSocket?: string | undefined; permissionMode?: PermissionMode | undefined; uid?: number | undefined };

export function launchPlan(policy: LaunchPolicy, step: ProfileStep, input: PlanInput): LaunchPlan | { refused: string } {
  const { profile, flowServer, sshAgentSocket, permissionMode, uid } = input;
  const places = policy.places(step);
  const refusedSource = fileSourceRefusal({ profile, secretSource: policy.secretSource, servers: policy.servers, claudeHome: policy.claudeHome });
  if (refusedSource !== undefined) return { refused: refusedSource };
  const folders = [gitRead(step.cwd, ['rev-parse', '--show-toplevel']) ?? step.cwd, places['{repository}']];
  const repositoryRefusal = repositorySettingsRefusal({ folders, profile });
  if (repositoryRefusal !== undefined) return { refused: repositoryRefusal };
  const claudeFiles = claudeSecretFiles(policy.claudeHome, policy.home);
  const hooks = gitHookPlaces({ home: policy.home, cwd: step.cwd });
  const guarded = [...new Set([...policyPaths(places, policy.home, policy.toolFolder), policy.skillsFolder, ...hooks, policy.commits.check, ...claudeFiles])];
  const secretPaths = [...new Set([...profile.sandbox.denyRead, ...claudeFiles])];
  const browser = stepBrowser(policy, step, profile);
  const outcome = profileOptions({
    profile,
    home: policy.home,
    claudeHome: policy.claudeHome,
    policyPaths: guarded,
    secretPaths,
    flowServer,
    browserServer: browser?.config,
    servers: policy.servers,
    sshAgentSocket,
    permissionMode,
    uid,
  });
  if ('refused' in outcome) return outcome;
  return {
    profile,
    options: { ...outcome.options, additionalDirectories: [policy.skillsFolder] },
    sshAgentSocket,
    browser,
    callPolicy: {
      cwd: step.cwd,
      home: policy.home,
      allow: [...profile.allow, ...profile.skills.map(skillRule)],
      deny: profile.deny,
      ask: profile.ask,
      readPlaces: profile.sandbox.read,
      secretPaths,
      policyPaths: guarded,
      domains: profile.sandbox.domains,
      browserHosts: profile.browser.hosts,
      commits: policy.commits,
      urlTargets: urlTargetsOf(profileChoice(step).actor),
    },
  };
}
