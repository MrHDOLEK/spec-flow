import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { folderVault } from '../../adapters/notes-folder/folder-vault.fixture.ts';
import type { DocumentCommands } from '../../core/process-engine/io/index.ts';
import { filesUnder, folderBackend, replaceFile } from '../../adapters/notes-folder/index.ts';
import type { TransferFiles } from './transfer-files.port.ts';
import { exportNotes, importNotes } from './vault-transfer.ts';

const FILES: TransferFiles = { filesUnder, replaceFile };

const TICKET = 'Tickets/ZZ-6-on-the-folder';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-transfer-')));
  roots.push(root);
  return root;
}

function notesIn(folder: string, analyst: string): void {
  mkdirSync(join(folder, TICKET), { recursive: true });
  mkdirSync(join(folder, 'Knowledge', 'Tickets'), { recursive: true });
  mkdirSync(join(folder, 'Boards'), { recursive: true });
  writeFileSync(join(folder, TICKET, '01-analyst.md'), analyst);
  writeFileSync(join(folder, TICKET, '_index.md'), '---\nid: ZZ-6\n---\n## Log\n');
  writeFileSync(join(folder, 'Knowledge', 'Tickets', 'ZZ-6.md'), '---\nid: ZZ-6\n---\n# ZZ-6\n');
  writeFileSync(join(folder, 'Boards', 'Pipeline.md'), '## Backlog\n');
}

function folderOf(root: string, name: string) {
  return folderBackend({ root: join(root, name), lock: { folder: join(root, 'locks'), vault: 'Manager', waitMs: 5 } });
}

describe('vault transfer', () => {
  it('vault transfer: export writes Tickets, Knowledge and Boards, and an import into an empty backend writes them back', async () => {
    const root = scratch();
    notesIn(join(root, 'from'), '# Analyst\n\n## Log\n');
    writeFileSync(join(root, 'from', 'loose.md'), 'not moved');
    const written = await exportNotes(folderOf(root, 'from'), FILES, join(root, 'copy'));
    expect(written.sort()).toEqual(
      ['Boards/Pipeline.md', 'Knowledge/Tickets/ZZ-6.md', `${TICKET}/01-analyst.md`, `${TICKET}/_index.md`].sort(),
    );
    expect(existsSync(join(root, 'copy', 'loose.md'))).toBe(false);
    await expect(exportNotes(folderOf(root, 'from'), FILES, join(root, 'copy'))).rejects.toThrow('already holds Tickets, Knowledge, Boards');

    mkdirSync(join(root, 'to'));
    const imported = await importNotes(folderOf(root, 'to'), FILES, join(root, 'copy'), false);
    expect(imported.written).toHaveLength(4);
    expect(readFileSync(join(root, 'to', TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n\n## Log\n');
  });

  it('vault transfer: import refuses an existing ticket without --force and names it, and --force replaces it with no doubled note', async () => {
    const root = scratch();
    notesIn(join(root, 'copy'), '# Analyst\n\nimported\n');
    for (const target of ['folder', 'plugin']) {
      const place = join(root, target);
      notesIn(place, '# Analyst\n\nlocal\n');
      writeFileSync(join(place, TICKET, '02-researcher.md'), '# Researcher\n');
      const vault = target === 'folder' ? folderOf(root, target) : folderVault(place);
      await expect(importNotes(vault, FILES, join(root, 'copy'), false)).rejects.toThrow(
        `${TICKET} exists: nothing imported. --force replaces them`,
      );
      expect(readFileSync(join(place, TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n\nlocal\n');

      const forced = await importNotes(vault, FILES, join(root, 'copy'), true);
      expect(forced.replacedTickets).toEqual([TICKET]);
      expect(forced.removed).toEqual([`${TICKET}/02-researcher.md`]);
      expect(readFileSync(join(place, TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n\nimported\n');
      expect(readdirSync(join(place, TICKET)).sort()).toEqual(['01-analyst.md', '_index.md']);
      expect(readdirSync(join(place, 'Boards'))).toEqual(['Pipeline.md']);
    }
  });

  it('vault transfer: an empty note is exported as an empty file', async () => {
    const root = scratch();
    notesIn(join(root, 'from'), '# Analyst\n');
    writeFileSync(join(root, 'from', TICKET, '03-architect.md'), '');
    const written = await exportNotes(folderOf(root, 'from'), FILES, join(root, 'copy'));
    expect(written).toContain(`${TICKET}/03-architect.md`);
    expect(readFileSync(join(root, 'copy', TICKET, '03-architect.md'), 'utf8')).toBe('');
    expect(readFileSync(join(root, 'copy', TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n');
  });

  it('vault transfer: a forced import that fails leaves the old ticket whole', async () => {
    const root = scratch();
    notesIn(join(root, 'copy'), '# Analyst\n\nimported\n');
    const place = join(root, 'folder');
    notesIn(place, '# Analyst\n\nlocal\n');
    writeFileSync(join(place, TICKET, '02-researcher.md'), '# Researcher\n');
    const backend = folderOf(root, 'folder');
    const failing: DocumentCommands = {
      run: async (command, params) =>
        command === 'create' && String(params.path).endsWith('/_index.md') ? 'Error: disk full' : backend.run(command, params),
    };
    await expect(importNotes(failing, FILES, join(root, 'copy'), true)).rejects.toThrow('nothing replaced');
    expect(readFileSync(join(place, TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n\nlocal\n');
    expect(readdirSync(join(place, TICKET)).sort()).toEqual(['01-analyst.md', '02-researcher.md', '_index.md']);
    expect(filesUnder(place).map((file) => file.slice(place.length + 1)).sort()).toEqual(
      ['Boards/Pipeline.md', 'Knowledge/Tickets/ZZ-6.md', `${TICKET}/01-analyst.md`, `${TICKET}/02-researcher.md`, `${TICKET}/_index.md`].sort(),
    );
  });

  it('vault transfer: a changed knowledge page or board also needs --force', async () => {
    const root = scratch();
    notesIn(join(root, 'copy'), '# Analyst\n');
    mkdirSync(join(root, 'folder', 'Boards'), { recursive: true });
    writeFileSync(join(root, 'folder', 'Boards', 'Pipeline.md'), '## Backlog\n\n- [ ] a card\n');
    await expect(importNotes(folderOf(root, 'folder'), FILES, join(root, 'copy'), false)).rejects.toThrow(
      'Boards/Pipeline.md exists: nothing imported',
    );
    expect(existsSync(join(root, 'folder', TICKET))).toBe(false);
  });

});
