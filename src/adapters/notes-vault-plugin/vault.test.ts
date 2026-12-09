import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FOLDER_VAULT_SWITCHES, emptyReadsLeft, folderVault, setEmptyReads } from '#adapters/notes-folder/folder-vault.fixture.ts';
import { VaultFailure, guardedVault } from '#adapters/note-write-lock';
import { pluginConnection } from './plugin-connection.ts';
import { STAND_IN_KEY as KEY, type PluginStandIn, startPluginStandIn } from './plugin-stand-in.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';

const NOTE = 'Tickets/ZZ-1-a/05-qa.md';
const LOG = /^## Log$/m;

function scratchVault() {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-vault-'));
  mkdirSync(join(root, 'Tickets', 'ZZ-1-a'), { recursive: true });
  writeFileSync(join(root, NOTE), '# QA\n\n## Work\n\n## Log\n- 2026-12-03 10:00 — opened\n');
  const vault = guardedVault({ commands: folderVault(root), retryMs: 0 });
  return { root, vault };
}

describe('vault', { timeout: PROCESS_TEST_MS }, () => {
  let root: string;
  let vault: ReturnType<typeof guardedVault>;

  beforeEach(() => {
    ({ root, vault } = scratchVault());
  });

  it('vault: a read is tried until it holds its marker', async () => {
    setEmptyReads(root, 3);
    expect(await vault.read(NOTE, LOG)).toContain('## Log');
    expect(emptyReadsLeft(root)).toBe('0');
  });

  it('vault: a read that never holds its marker fails after five tries', async () => {
    setEmptyReads(root, 99);
    await expect(vault.read(NOTE, LOG)).rejects.toThrow(`vault read of ${NOTE} lacks '^## Log$' after 5 tries`);
    expect(emptyReadsLeft(root)).toBe('94');
  });

  it('vault: a read falls back to the note on disk in SPEC_VAULT_DIR', async () => {
    setEmptyReads(root, 99);
    vault.folderOnDisk = root;
    expect(await vault.read(NOTE, LOG)).toContain('- 2026-12-03 10:00 — opened');
  });

  it('vault: a read of an empty path is refused', async () => {
    await expect(vault.read('', LOG)).rejects.toThrow(VaultFailure);
  });

  it('vault: a write without the marker writes nothing', async () => {
    const before = readFileSync(join(root, NOTE), 'utf8');
    await expect(vault.write(NOTE, '# QA\n', LOG)).rejects.toThrow('nothing written');
    expect(readFileSync(join(root, NOTE), 'utf8')).toBe(before);
  });

  it('vault: a write is read back, and a lost write fails', async () => {
    await vault.write(NOTE, '# QA\n\n## Log\n- new\n', LOG);
    expect(readFileSync(join(root, NOTE), 'utf8')).toBe('# QA\n\n## Log\n- new\n');
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.dropCreate), 'Tickets/ZZ-1-a/06');
    await expect(vault.write('Tickets/ZZ-1-a/06-new.md', '## Log\n', LOG)).rejects.toThrow('lacks');
  });
});

describe('vault plugin connection', { timeout: PROCESS_TEST_MS }, () => {
  let root: string;
  let standIn: PluginStandIn;

  beforeAll(async () => {
    ({ root } = scratchVault());
    standIn = await startPluginStandIn(root);
  });

  afterAll(async () => {
    await new Promise((resolve) => standIn.server.close(resolve));
  });

  it('vault: the plugin connection sends the key and returns the text of execute', async () => {
    const connection = pluginConnection({ url: standIn.url, key: async () => KEY, vaultName: 'Manager' });
    const vault = guardedVault({ commands: connection, retryMs: 0 });
    expect(await vault.read(NOTE, LOG)).toContain('- 2026-12-03 10:00 — opened');
    expect(await vault.run('read', { path: 'Nope.md' })).toBe('Error: File "Nope.md" not found.');
    await vault.write(NOTE, '# QA\n\n## Log\n- written over MCP\n', LOG);
    expect(readFileSync(join(root, NOTE), 'utf8')).toBe('# QA\n\n## Log\n- written over MCP\n');
    expect(standIn.calls[0]).toEqual({ command: 'read', vault: 'Manager', params: { path: NOTE }, flags: [] });
    const create = standIn.calls.find((call) => call.command === 'create');
    expect(create?.flags).toEqual(['overwrite']);
    expect(create?.params.overwrite).toBeUndefined();
    await connection.close();
  });

  it('vault: a wrong key and a closed port read as a silent vault', async () => {
    const wrongKey = pluginConnection({ url: standIn.url, key: async () => 'wrong' });
    expect(await wrongKey.run('read', { path: NOTE })).toBe('');
    const closed = pluginConnection({ url: 'http://127.0.0.1:9/mcp', key: async () => KEY, timeoutMs: 2000 });
    expect(await closed.run('read', { path: NOTE })).toBe('');
  });
});
