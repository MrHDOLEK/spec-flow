import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export const PLACE_VARIABLES = [
  'SPEC_VAULT_DIR',
  'SPEC_VAULT',
  'SPEC_LOCK_DIR',
  'SPEC_RUN_CLAUDE_HOME',
  'SPEC_RUN_CLAUDE_PATH',
  'SPEC_RUN_MANAGED_SETTINGS',
  'XDG_CONFIG_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
] as const;

export function withoutPlaceVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const names: readonly string[] = PLACE_VARIABLES;
  return Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));
}

type StandInPlaces = {
  notesFolder: string;
  claudeHome: string;
  claudeProgram: string;
  obsidianSettings: string;
  managedSettings: string;
  secretFolder: string;
  programFolder: string;
};

function standInPlaces(home: string, notesFolder: string): StandInPlaces {
  return {
    notesFolder,
    claudeHome: join(home, '.claude'),
    claudeProgram: join(home, '.local', 'bin', 'claude'),
    obsidianSettings: join(home, '.config', 'obsidian'),
    managedSettings: join(home, 'managed', 'managed-settings.json'),
    secretFolder: join(home, '.config', '1Password'),
    programFolder: join(home, 'programs', 'bin'),
  };
}

export function standInMachineText(home: string): string {
  const places = standInPlaces(home, '');
  return [
    'machine:',
    `  claudeHome: ${JSON.stringify(places.claudeHome)}`,
    `  claudeProgram: ${JSON.stringify(places.claudeProgram)}`,
    `  obsidianSettings: ${JSON.stringify(places.obsidianSettings)}`,
    `  managedSettings: [${JSON.stringify(places.managedSettings)}]`,
    `  secretFolders: [${JSON.stringify(places.secretFolder)}]`,
    `  programFolders: [${JSON.stringify(places.programFolder)}]`,
    '',
  ].join('\n');
}

function standInNotesKeys(notesFolder: string): string {
  return `  folder: ${JSON.stringify(notesFolder)}\n  vault: ${JSON.stringify(basename(notesFolder))}\n`;
}

export function standInPlacesText(home: string, notesFolder: string): string {
  return `notes:\n${standInNotesKeys(notesFolder)}${standInMachineText(home)}`;
}

const NOTES_BLOCK = /^notes:\n/m;

export function standInUserFile(home: string, text = ''): string {
  const folder = join(home, '.config', 'spec-run');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'config.yaml');
  const notesFolder = join(home, 'notes');
  mkdirSync(notesFolder, { recursive: true });
  const notes = NOTES_BLOCK.test(text) ? text.replace(NOTES_BLOCK, (block) => `${block}${standInNotesKeys(notesFolder)}`) : `${text}notes:\n${standInNotesKeys(notesFolder)}`;
  writeFileSync(file, `${notes}${standInMachineText(home)}`);
  return file;
}
