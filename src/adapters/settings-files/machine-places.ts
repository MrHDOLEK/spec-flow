import type { RunConfiguration } from './configuration-schema.ts';
import { homePlace } from './home-place.ts';
import { notesFolderOf } from './notes-folder-path.ts';

type Machine = NonNullable<RunConfiguration['machine']>;

type MachinePlaces = {
  readonly notesFolder: string;
  readonly claudeHome: string;
  readonly claudeProgram: string;
  readonly obsidianSettings: string;
  readonly managedSettings: readonly string[];
  readonly secretFolders: readonly string[];
  readonly programFolders: readonly string[];
};

export const MACHINE_KEYS = ['claudeHome', 'claudeProgram', 'obsidianSettings', 'managedSettings', 'secretFolders', 'programFolders'] as const;

const INSTALL_COMMAND = 'spec-run install';

class MachinePlacesMissing extends Error {}

type PlacedConfiguration = Pick<RunConfiguration, 'notes' | 'machine'>;

export function missingMachinePlaces(configuration: PlacedConfiguration): string[] {
  const machine: Machine = configuration.machine ?? {};
  const notes = configuration.notes.folder ? [] : ['notes.folder'];
  return [...notes, ...MACHINE_KEYS.filter((key) => machine[key] === undefined).map((key) => `machine.${key}`)];
}

export function machinePlacesRefusal(missing: readonly string[]): string {
  return `the configuration lacks ${missing.join(', ')}: run ${INSTALL_COMMAND}`;
}

function placedPaths(paths: readonly string[], home: string): string[] {
  return [...new Set(paths.map((path) => homePlace(path, home)))];
}

export function placedMachine(machine: Machine | undefined, home: string): Machine {
  return Object.fromEntries(
    Object.entries(machine ?? {}).map(([key, value]) => [key, typeof value === 'string' ? homePlace(value, home) : placedPaths(value ?? [], home)]),
  ) as Machine;
}

export function claudeHomeOf(configuration: PlacedConfiguration, home: string): string {
  const folder = placedMachine(configuration.machine, home).claudeHome;
  if (folder === undefined) throw new MachinePlacesMissing(machinePlacesRefusal(['machine.claudeHome']));
  return folder;
}

export function machinePlacesOf(configuration: PlacedConfiguration, home: string): MachinePlaces {
  const missing = missingMachinePlaces(configuration);
  const machine = placedMachine(configuration.machine, home);
  const { claudeHome, claudeProgram, obsidianSettings, managedSettings, secretFolders, programFolders } = machine;
  if (missing.length > 0 || claudeHome === undefined || claudeProgram === undefined || obsidianSettings === undefined) throw new MachinePlacesMissing(machinePlacesRefusal(missing));
  return {
    notesFolder: notesFolderOf(configuration.notes, home),
    claudeHome,
    claudeProgram,
    obsidianSettings,
    managedSettings: managedSettings ?? [],
    secretFolders: secretFolders ?? [],
    programFolders: programFolders ?? [],
  };
}
