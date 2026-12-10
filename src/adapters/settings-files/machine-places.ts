import type { RunConfiguration } from './configuration-schema.ts';
import { homePlace } from './home-place.ts';
import { notesFolderOf } from './notes-folder-path.ts';

type Machine = NonNullable<RunConfiguration['machine']>;

export type MachinePlaces = {
  readonly notesFolder: string;
  readonly claudeHome: string;
  readonly claudeProgram: string;
  readonly obsidianSettings: string;
  readonly managedSettings: readonly string[];
  readonly secretFolders: readonly string[];
  readonly programFolders: readonly string[];
};

export const MACHINE_KEYS = ['claudeHome', 'claudeProgram', 'obsidianSettings', 'managedSettings', 'secretFolders', 'programFolders'] as const;

export const INSTALL_COMMAND = 'spec-run install';

export class MachinePlacesMissing extends Error {}

type PlacedConfiguration = Pick<RunConfiguration, 'notes' | 'machine'>;

export function missingMachinePlaces(configuration: PlacedConfiguration): string[] {
  const machine: Machine = configuration.machine ?? {};
  const notes = configuration.notes.folder ? [] : ['notes.folder'];
  return [...notes, ...MACHINE_KEYS.filter((key) => machine[key] === undefined).map((key) => `machine.${key}`)];
}

export function machinePlacesRefusal(missing: readonly string[]): string {
  return `the configuration lacks ${missing.join(', ')}: run ${INSTALL_COMMAND}`;
}

export function claudeHomeOf(configuration: PlacedConfiguration, home: string): string {
  const folder = configuration.machine?.claudeHome;
  if (folder === undefined) throw new MachinePlacesMissing(machinePlacesRefusal(['machine.claudeHome']));
  return homePlace(folder, home);
}

export function machinePlacesOf(configuration: PlacedConfiguration, home: string): MachinePlaces {
  const missing = missingMachinePlaces(configuration);
  const machine = configuration.machine;
  if (missing.length > 0 || machine === undefined) throw new MachinePlacesMissing(machinePlacesRefusal(missing));
  const placed = (path: string | undefined) => homePlace(path ?? '', home);
  const listed = (paths: readonly string[] | undefined) => (paths ?? []).map((path) => homePlace(path, home));
  return {
    notesFolder: notesFolderOf(configuration.notes, home),
    claudeHome: claudeHomeOf(configuration, home),
    claudeProgram: placed(machine.claudeProgram),
    obsidianSettings: placed(machine.obsidianSettings),
    managedSettings: listed(machine.managedSettings),
    secretFolders: listed(machine.secretFolders),
    programFolders: listed(machine.programFolders),
  };
}
