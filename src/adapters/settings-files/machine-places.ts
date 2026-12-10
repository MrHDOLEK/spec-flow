import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import type { Environment } from '#lib/child-environment';
import type { RunConfiguration } from './configuration-schema.ts';
import { homePlace } from './home-place.ts';
import type { MergedConfiguration } from './layer-merge.ts';
import { notesFolderOf } from './notes-folder-path.ts';
import { realPlace } from './real-place.ts';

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

const VAULT_BACKEND: RunConfiguration['notes']['backend'] = 'obsidian';
const ENVIRONMENT_LAYER = 'environment';

export function missingNotesFolderRefusal(merged: Pick<MergedConfiguration, 'configuration' | 'origins'>, home: string): string | undefined {
  const { notes } = merged.configuration;
  if (notes.backend !== VAULT_BACKEND || !notes.folder) return undefined;
  const folder = homePlace(notes.folder, home);
  if (existsSync(folder)) return undefined;
  const origin = merged.origins.get('notes.folder')?.at(-1);
  if (origin?.layer === ENVIRONMENT_LAYER) return `${origin.place} names the notes folder ${folder}, which does not exist: unset ${origin.place} or point it at the vault`;
  return `notes.folder names ${folder}, which does not exist: run spec-run config set notes.folder <path>`;
}

export function vaultNameRefusal(configuration: PlacedConfiguration, env: Environment, home: string): string | undefined {
  const { notes } = configuration;
  if (notes.backend !== VAULT_BACKEND || !notes.folder) return undefined;
  const named = env.SPEC_VAULT || notes.vault;
  const folder = homePlace(notes.folder, home);
  const written = basename(folder);
  const held = existsSync(folder) ? basename(realPlace(folder)) : written;
  if (named === written || named === held) return undefined;
  if (env.SPEC_VAULT) return `SPEC_VAULT names the vault ${named}, and notes.folder ${folder} holds the vault ${held}: unset SPEC_VAULT or set it to ${held}`;
  return `notes.vault names the vault ${named}, and notes.folder ${folder} holds the vault ${held}: run spec-run config set notes.vault ${held}`;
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
