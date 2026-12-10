import type { AgentProfile, TurnRole, PathPlaces } from '#engine/values';
import type { CallFactsReader } from './call-facts.ts';
import type { CommitRules } from './commit-rules.ts';
import type { ProfileChoice } from './profile-choices.ts';

export type ProfileStep = { specId: string; owner: string; noteActor: string; role: TurnRole; cwd: string };

export type SecretSourceKind = '1password' | 'file';

export type ConfiguredServer =
  | { readonly type?: 'stdio'; readonly command: string; readonly args?: readonly string[]; readonly env?: Readonly<Record<string, string>> }
  | { readonly type: 'http' | 'sse'; readonly url: string; readonly headers?: Readonly<Record<string, string>> };

export type PlanPolicy = {
  home: string;
  claudeHome: string;
  toolFolder: string;
  skillsFolder: string;
  configurationRoot: string;
  configurationFolder: string;
  stateFolder: string;
  toolFolders: readonly string[];
  secretFolders: readonly string[];
  programFolders: readonly string[];
  secretSource: SecretSourceKind;
  commits: CommitRules;
  servers: Readonly<Record<string, ConfiguredServer>>;
  facts: CallFactsReader;
};

export type ProfilePolicy = {
  profile(choice: ProfileChoice): AgentProfile;
  places(step: ProfileStep): PathPlaces;
  home: string;
};

export type InstalledPlugin = { readonly name: string; readonly hooks: boolean };

export type ClaudeHomeFacts = { readonly settings: Readonly<Record<string, unknown>>; readonly plugins: readonly InstalledPlugin[] };

export type SettingsFileFacts = { readonly file: string; readonly settings: Readonly<Record<string, unknown>> } | { readonly file: string; readonly unreadable: string };

export type LaunchFacts = {
  readonly worktree: string;
  readonly hookPlaces: readonly string[];
  readonly repositorySettings: readonly SettingsFileFacts[];
  readonly claudeHome: ClaudeHomeFacts;
  readonly heldSkills: readonly string[];
};
