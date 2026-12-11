import { type AgentProfile, BROWSER_SERVER_NAME, type MachineFacts, type ModeName, type PathPlaces } from '#engine/values';
import type { PermissionMode } from '#engine/rules';
import type { CallPolicy, LaunchFacts, ModeLists, PlannedLaunch, PlanPolicy, ProfilePolicy, ProfileStep } from '../values/index.ts';
import { callJudge } from './call-decision.ts';
import { fileSourceRefusal, repositorySettingsRefusal } from './launch-guards.ts';
import { skillRule } from './permission-rules.ts';
import { plannedOptions } from './planned-options.ts';
import { profileChoice, urlTargetsOf } from './profile-choice.ts';
import { claudeSecretFiles, movedConfigurationPaths, placedProfile, policyPaths } from './profile-places.ts';

export type PlanInput = {
  profile: AgentProfile;
  places: PathPlaces;
  facts: LaunchFacts;
  definition: ModeLists<PermissionMode>;
  sshAgentSocket?: string | undefined;
  permissionMode?: ModeName | undefined;
  machine: MachineFacts;
};

function hostWrites(profile: AgentProfile, places: PathPlaces): NonNullable<CallPolicy['host']> {
  return { writes: [...new Set([places['{worktree}'], places['{tmp}'], ...profile.sandbox.write])], denyWrites: profile.sandbox.denyWrite };
}

export function stepProfile(policy: ProfilePolicy, step: ProfileStep): AgentProfile {
  return placedProfile(policy.profile(profileChoice(step)), policy.places(step), policy.home);
}

export function launchPlan(policy: PlanPolicy, step: ProfileStep, input: PlanInput): PlannedLaunch | { refused: string } {
  const { profile, places, facts, sshAgentSocket } = input;
  const refusedSource = fileSourceRefusal({ profile, secretSource: policy.secretSource, servers: policy.servers, claudeHome: facts.claudeHome });
  if (refusedSource !== undefined) return { refused: refusedSource };
  const repositoryRefusal = repositorySettingsRefusal({ files: facts.repositorySettings, profile });
  if (repositoryRefusal !== undefined) return { refused: repositoryRefusal };
  const claudeFiles = claudeSecretFiles(policy.claudeHome, policy.home);
  const guarded = [...new Set([...policyPaths(places, policy.configurationFolder, policy.toolFolder), ...policy.toolFolders, policy.skillsFolder, ...facts.hookPlaces, policy.commits.check, ...claudeFiles])];
  const movedDenies = movedConfigurationPaths([...profile.sandbox.denyRead, ...policy.secretFolders], policy.home, policy.configurationRoot);
  const secretPaths = [...new Set([...profile.sandbox.denyRead, ...movedDenies, ...policy.secretFolders, policy.configurationFolder, policy.stateFolder, ...policy.toolFolders, ...claudeFiles])];
  const servesBrowser = profile.toolServers.includes(BROWSER_SERVER_NAME);
  const options = plannedOptions({
    profile,
    home: policy.home,
    claudeHome: policy.claudeHome,
    claudeFacts: facts.claudeHome,
    heldSkills: facts.heldSkills,
    policyPaths: guarded,
    secretPaths,
    servers: policy.servers,
    servesBrowser,
    definition: input.definition,
    sshAgentSocket,
    permissionMode: input.permissionMode,
    machine: input.machine,
  });
  if ('refused' in options) return options;
  const callPolicy: CallPolicy = {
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
    facts: policy.facts,
    programFolders: policy.programFolders,
    ...(profile.sandbox.kind === 'host' ? { host: hostWrites(profile, places) } : {}),
  };
  return { profile, options, additionalDirectories: [policy.skillsFolder], sshAgentSocket, servesBrowser, callPolicy, calls: callJudge(callPolicy) };
}
