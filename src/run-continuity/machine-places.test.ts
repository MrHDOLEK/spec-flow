import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfiguration } from '#adapters/settings-files';
import { SecretRedactor } from '#lib/secret-redaction';
import { processWiring, specFlowPorts } from '#command-line/start-up';
import { standInObjects } from './run-claims.fixture.ts';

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

  it('refuses a joined machine list in a repository file', () => {
    const at = machine(MACHINE_BLOCK);
    writeFileSync(join(at.repository, '.spec-run.yaml'), 'machine:\n  managedSettings: [/elsewhere/managed-settings.json]\n');

    const refusal = refusalOf(() => loadConfiguration({ home: at.home, cwd: at.repository, env: { HOME: at.home } }));

    expect(refusal).toContain('machine.managedSettings: repository files may only narrow');
  });
});

describe('machine places: SPEC_VAULT_DIR names the vault of the obsidian backend only', () => {
  it.each([
    ['obsidian', '/over/vault'],
    ['folder', '/places/notes'],
  ])('under notes.backend %s, notes.folder is %s', (backend, folder) => {
    const at = machine(`${MACHINE_BLOCK}notes:\n  backend: ${backend}\n  folder: /places/notes\n`);

    const notes = loadConfiguration({ home: at.home, cwd: at.repository, env: { HOME: at.home, SPEC_VAULT_DIR: '/over/vault' } }).configuration.notes;

    expect(notes.folder).toBe(folder);
  });
});

describe('machine places: the run reads each place from the configuration', () => {
  async function placesOf(variables: (home: string) => Record<string, string>, machineBlock = MACHINE_BLOCK) {
    const at = machine('');
    const vault = join(at.home, 'vault');
    mkdirSync(vault);
    writeFileSync(join(at.home, '.config', 'spec-run', 'config.yaml'), `${machineBlock}notes:\n  folder: ${vault}\n`);
    const placed = { HOME: at.home, ...variables(at.home) };
    const wiring = await processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: at.home, env: placed, cwd: at.repository });
    const notes = () => loadConfiguration({ home: at.home, cwd: at.repository, env: placed }).configuration.notes;
    const ports = await specFlowPorts({ commands: { run: async () => '' }, cwd: at.repository, env: placed, notes });
    wiring.stores.close();
    return {
      home: at.home,
      claudeHome: wiring.policy.claudeHome,
      claudeProgram: wiring.claudePath,
      account: wiring.accounts?.('default'),
      notes: wiring.notesFolder,
      onDisk: ports.documents.folderOnDisk,
      secretFolders: wiring.configuration.machine?.secretFolders,
      policySecretFolders: wiring.policy.secretFolders,
      programFolders: wiring.policy.programFolders,
    };
  }

  it('takes the Claude home, the Claude program, the vault folder and the folder lists from the user file', async () => {
    const { home, ...places } = await placesOf(() => ({}));

    expect(places).toEqual({
      claudeHome: '/places/claude',
      claudeProgram: '/places/bin/claude',
      account: { name: 'default', home: '/places/claude' },
      notes: join(home, 'vault'),
      onDisk: join(home, 'vault'),
      secretFolders: ['/places/1Password'],
      policySecretFolders: ['/places/1Password'],
      programFolders: ['/places/bin'],
    });
  });

  it('runs with an empty secretFolders list, as on a machine with no 1Password', async () => {
    const block = MACHINE_BLOCK.replace('secretFolders: [/places/1Password]', 'secretFolders: []');

    const places = await placesOf(() => ({}), block);

    expect({ secretFolders: places.secretFolders, policySecretFolders: places.policySecretFolders }).toEqual({ secretFolders: [], policySecretFolders: [] });
  });

  it('lets a set override variable win over the user file', async () => {
    const places = await placesOf((home) => {
      mkdirSync(join(home, 'over-vault'));
      return { SPEC_RUN_CLAUDE_HOME: '/over/claude', SPEC_RUN_CLAUDE_PATH: '/over/bin/claude', SPEC_VAULT_DIR: join(home, 'over-vault') };
    });

    expect({ claudeHome: places.claudeHome, claudeProgram: places.claudeProgram, account: places.account, notes: places.notes, onDisk: places.onDisk }).toEqual({
      claudeHome: '/over/claude',
      claudeProgram: '/over/bin/claude',
      account: { name: 'default', home: '/over/claude' },
      notes: join(places.home, 'over-vault'),
      onDisk: join(places.home, 'over-vault'),
    });
  });
});

describe('machine places: under obsidian, SPEC_VAULT names the vault of notes.folder', () => {
  it('refuses SPEC_VAULT=Other when notes.folder holds the vault Manager', async () => {
    const at = machine('');
    const vault = join(at.home, 'Manager');
    mkdirSync(vault);
    writeFileSync(join(at.home, '.config', 'spec-run', 'config.yaml'), `${MACHINE_BLOCK}notes:\n  backend: obsidian\n  folder: ${vault}\n`);

    const wiring = processWiring({ objects: standInObjects(), redactor: new SecretRedactor(), home: at.home, env: { HOME: at.home, SPEC_VAULT: 'Other' }, cwd: at.repository });

    await expect(wiring).rejects.toThrow(`SPEC_VAULT names the vault Other, and notes.folder ${vault} holds the vault Manager: unset SPEC_VAULT or set it to Manager`);
  });
});
