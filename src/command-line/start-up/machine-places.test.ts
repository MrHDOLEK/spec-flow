import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfiguration } from '#adapters/settings-files';

type Machine = { home: string; repository: string };

const MACHINE_BLOCK = [
  'machine:',
  '  claudeHome: /places/claude',
  '  claudeProgram: /places/bin/claude',
  '  obsidianSettings: /places/obsidian',
  '  managedSettings: [/places/managed-settings.json]',
  '  secretFolders: [/places/1Password]',
  '  programFolders: [/places/bin]',
  '',
].join('\n');

function machine(userText: string): Machine {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-machine-places-'));
  const home = join(root, 'home');
  const repository = join(root, 'repository');
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  mkdirSync(join(repository, '.git'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), userText);
  return { home, repository };
}

function refusalOf(load: () => unknown): string {
  try {
    load();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'loaded';
}

describe('machine places: a repository file cannot name machine', () => {
  it('loads the machine block from the user file and refuses it in a repository file', () => {
    const at = machine(MACHINE_BLOCK);
    const load = () => loadConfiguration({ home: at.home, cwd: at.repository, env: { HOME: at.home } }).configuration;

    const fromUser = refusalOf(load);
    writeFileSync(join(at.repository, '.spec-run.yaml'), 'machine:\n  claudeHome: /elsewhere\n');
    const fromRepository = refusalOf(load);

    expect(fromUser).toBe('loaded');
    expect(fromRepository).toContain('machine.claudeHome: repository files may only narrow');
  });
});
