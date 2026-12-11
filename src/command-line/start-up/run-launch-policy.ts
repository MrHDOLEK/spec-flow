import { dirname } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { xdgFolders } from '#lib/xdg-folders';
import type { PathPlaces } from '#engine/api';
import { type ProfileChoice, type ProfileStep, stepPlacesOf } from '#processes/spec-flow/api';
import { launchPlanner, type RunLaunchPolicy } from './launch-planner.ts';
import { runStateOf } from './run-state.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type SettingsFiles = WiringAdapters['settingsFiles'];

export type PolicyInput = {
  configuration: import('#adapters/settings-files').RunConfiguration;
  env: Environment;
  home: string;
  repository: string;
  tmpRoot?: string;
};

type ActorName = import('#adapters/settings-files').ActorName;

function knownActor(settingsFiles: SettingsFiles, name: string): ActorName {
  const known: readonly string[] = settingsFiles.ACTOR_NAMES;
  if (!known.includes(name)) throw new Error(`no profile for ${name}; the profiles: ${settingsFiles.ACTOR_NAMES.join(', ')}`);
  return name as ActorName;
}

export function notesPlace(input: PolicyInput, { settingsFiles }: Pick<WiringAdapters, 'settingsFiles'>): string {
  return settingsFiles.notesFolderOf(input.configuration.notes, input.home);
}

export function stepPlaces(step: ProfileStep, notes: string, tmp: string, { versionHistory }: Pick<WiringAdapters, 'versionHistory'>): PathPlaces {
  return stepPlacesOf(versionHistory.stepGitFacts(step.cwd), notes, tmp);
}

export function runLaunchPolicy(input: PolicyInput, adapters: WiringAdapters): RunLaunchPolicy {
  const { configuration, env, home } = input;
  const { callTargetFacts, codingAgent, scratchFolders, settingsFiles, versionHistory } = adapters;
  const roots = xdgFolders(env, home);
  const machine = settingsFiles.machinePlacesOf(configuration, home);
  const configurationFolder = dirname(settingsFiles.userFile(roots.configuration));
  const stateFolder = runStateOf(env, home).folder;
  const defaultFolders = [dirname(settingsFiles.userFile(xdgFolders({}, home).configuration)), runStateOf({}, home).folder];
  const tmpFolders = new scratchFolders.RunTmpFolders(input.tmpRoot ?? scratchFolders.systemTmpRoot());
  return {
    profile: (choice: ProfileChoice) => settingsFiles.agentProfile(configuration, knownActor(settingsFiles, choice.actor), choice.slice),
    places: (step) => stepPlaces(step, notesPlace(input, adapters), tmpFolders.folder(step.specId, step.owner), adapters),
    removeTmp: (specId) => tmpFolders.remove(specId),
    home,
    claudeHome: machine.claudeHome,
    toolFolder: input.repository,
    skillsFolder: codingAgent.skillsFolderOf(roots.data),
    configurationRoot: roots.configuration,
    configurationFolder,
    stateFolder,
    toolFolders: [...new Set([configurationFolder, stateFolder, ...defaultFolders])],
    secretFolders: machine.secretFolders,
    programFolders: machine.programFolders,
    secretSource: configuration.secrets.source,
    commits: callTargetFacts.startCommitRules(configuration.commits),
    permissionMinutes: configuration.limits.permissionMinutes,
    servers: {},
    languages: configuration.language,
    facts: callTargetFacts.systemCallFacts(versionHistory.gitRead),
    planner: launchPlanner(adapters, env),
  };
}
