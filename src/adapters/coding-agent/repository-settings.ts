import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLAUDE_SETTINGS_FILES, type SettingsFileFacts } from '../../processes/spec-flow/values/index.ts';

const SETTINGS_FOLDER = '.claude';

function settingsFiles(folders: readonly string[]): string[] {
  return [...new Set(folders)].flatMap((folder) => CLAUDE_SETTINGS_FILES.map((name) => join(folder, SETTINGS_FOLDER, name))).filter((file) => existsSync(file));
}

function readSettings(file: string): SettingsFileFacts {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof value === 'object' && value !== null ? { file, settings: value as Record<string, unknown> } : { file, unreadable: `${file}: not a JSON object` };
  } catch {
    return { file, unreadable: `${file}: not JSON` };
  }
}

export function repositorySettingsFacts(folders: readonly string[]): SettingsFileFacts[] {
  return settingsFiles(folders).map(readSettings);
}
