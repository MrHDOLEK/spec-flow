import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { contextSourceContract } from '../../core/process-engine/io/context-source.contract.ts';
import { guardedVault } from '../note-write-lock/index.ts';
import { FOLDER_VAULT_SWITCHES, folderVault, setEmptyReads } from '../notes-folder/folder-vault.fixture.ts';
import { folderBackend } from '../notes-folder/index.ts';
import { KNOWLEDGE_PAGES, KNOWLEDGE_TOPICS } from './knowledge-names.ts';
import { KnowledgeSource } from './index.ts';

function writeNotes(root: string, folder: string, notes: Readonly<Record<string, string>>): void {
  mkdirSync(join(root, folder), { recursive: true });
  for (const [name, text] of Object.entries(notes)) writeFileSync(join(root, folder, `${name}.md`), text);
}

const PAGE_NAME = 'Billing retries';

function vaultRoot(): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'vault-knowledge-')));
  onTestFinished(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'vault');
  writeNotes(root, KNOWLEDGE_PAGES, { [PAGE_NAME]: '# Billing retries\n\nA payment retries three times.' });
  return root;
}

function faultySource(root: string): KnowledgeSource {
  return new KnowledgeSource(guardedVault({ commands: folderVault(root), readTries: 1, retryMs: 0 }));
}

contextSourceContract('KnowledgeSource on guardedVault and folderBackend', async ({ pages, topics }) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'vault-knowledge-')));
  onTestFinished(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'vault');
  writeNotes(root, KNOWLEDGE_PAGES, pages);
  writeNotes(root, KNOWLEDGE_TOPICS, Object.fromEntries(topics.map((topic) => [topic, '#topic\n'])));
  const commands = folderBackend({ root, lock: { folder: join(base, 'locks'), vault: 'Manager', waitMs: 5 } });
  return new KnowledgeSource(guardedVault({ commands, readTries: 1, retryMs: 0 }));
});

describe('KnowledgeSource on a vault that does not answer', () => {
  it('a search refuses an empty search answer', async () => {
    const root = vaultRoot();
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.searchSilent), '');

    const searching = faultySource(root).search('payment');

    await expect(searching).rejects.toThrow('the vault did not answer');
  });

  it('a search refuses a listed page that does not read', async () => {
    const root = vaultRoot();
    setEmptyReads(root, 1);

    const searching = faultySource(root).search('payment');

    await expect(searching).rejects.toThrow(`${PAGE_NAME} did not read`);
  });

  it("a search refuses the vault's error answer", async () => {
    const root = vaultRoot();
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.searchError), '');

    const searching = faultySource(root).search('payment');

    await expect(searching).rejects.toThrow('the vault did not answer');
  });

  it('a search refuses no match that the control search does not confirm', async () => {
    const root = vaultRoot();
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.controlFindsNothing), '');

    const searching = faultySource(root).search('kangaroo');

    await expect(searching).rejects.toThrow('the vault did not answer');
  });

  it('a read refuses a page that does not read', async () => {
    const root = vaultRoot();
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.readError), '');

    const reading = faultySource(root).read(PAGE_NAME);

    await expect(reading).rejects.toThrow(`${PAGE_NAME} did not read`);
  });

  it('the topics refuse an empty file list', async () => {
    const root = vaultRoot();
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.filesSilent), '');

    const listing = faultySource(root).topics();

    await expect(listing).rejects.toThrow('the vault did not answer');
  });

  it("the topics refuse the vault's error answer", async () => {
    const root = vaultRoot();
    writeFileSync(join(root, FOLDER_VAULT_SWITCHES.filesError), '');

    const listing = faultySource(root).topics();

    await expect(listing).rejects.toThrow('the vault did not answer');
  });
});
