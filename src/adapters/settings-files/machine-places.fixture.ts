import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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

export function standInPlacesText(home: string, notesFolder: string): string {
  return `notes:\n  folder: ${JSON.stringify(notesFolder)}\n${standInMachineText(home)}`;
}

export function standInUserFile(home: string, text = ''): string {
  const folder = join(home, '.config', 'spec-run');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'config.yaml');
  writeFileSync(file, `${text}${standInPlacesText(home, join(home, 'notes'))}`);
  return file;
}
