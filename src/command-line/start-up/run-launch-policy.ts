import type { Environment } from '../../lib/child-environment/index.ts';
import type { PathPlaces } from '../../core/process-engine/api/index.ts';
import { type ProfileChoice, type ProfileStep, stepPlacesOf } from '../../processes/spec-flow/api/index.ts';
import { launchPlanner, type RunLaunchPolicy } from './launch-planner.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type SettingsFiles = WiringAdapters['settingsFiles'];

export type PolicyInput = {
  configuration: import('../../adapters/settings-files/index.ts').RunConfiguration;
  env: Environment;
  home: string;
  repository: string;
  tmpRoot?: string;
};

type ActorName = import('../../adapters/settings-files/index.ts').ActorName;

function knownActor(settingsFiles: SettingsFiles, name: string): ActorName {
  const known: readonly string[] = settingsFiles.ACTOR_NAMES;
  if (!known.includes(name)) throw new Error(`no profile for ${name}; the profiles: ${settingsFiles.ACTOR_NAMES.join(', ')}`);
  return name as ActorName;
}

export function notesPlace(input: PolicyInput, { settingsFiles, notesVaultPlugin }: Pick<WiringAdapters, 'settingsFiles' | 'notesVaultPlugin'>): string {
  const notes = input.configuration.notes;
  if (notes.backend === 'folder') return settingsFiles.notesFolderOf(notes, input.home);
  return notesVaultPlugin.obsidianVaultFolder(input.env, input.home, notes.vault);
}

export function stepPlaces(step: ProfileStep, notes: string, tmp: string, { versionHistory }: Pick<WiringAdapters, 'versionHistory'>): PathPlaces {
  return stepPlacesOf(versionHistory.stepGitFacts(step.cwd), notes, tmp);
}

export function runLaunchPolicy(input: PolicyInput, adapters: WiringAdapters): RunLaunchPolicy {
  const { configuration, env, home } = input;
  const { callTargetFacts, codingAgent, scratchFolders, settingsFiles, versionHistory } = adapters;
  const tmpFolders = new scratchFolders.RunTmpFolders(input.tmpRoot ?? scratchFolders.systemTmpRoot());
  return {
    profile: (choice: ProfileChoice) => settingsFiles.agentProfile(configuration, knownActor(settingsFiles, choice.actor), choice.slice),
    places: (step) => stepPlaces(step, notesPlace(input, adapters), tmpFolders.folder(step.specId, step.owner), adapters),
    removeTmp: (specId) => tmpFolders.remove(specId),
    home,
    claudeHome: codingAgent.claudeHomeOf(env, home),
    toolFolder: input.repository,
    skillsFolder: codingAgent.skillsFolderOf(home),
    secretSource: configuration.secrets.source,
    commits: callTargetFacts.startCommitRules(configuration.commits),
    permissionMinutes: configuration.limits.permissionMinutes,
    servers: {},
    languages: configuration.language,
    facts: callTargetFacts.systemCallFacts(versionHistory.gitRead),
    planner: launchPlanner(adapters),
  };
}
