import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CliDeps, main } from '../../cli.ts';
import { notesChangeRefusal } from '../../cli/vault.ts';
import { MemoryRunStore, newSnapshot } from '../../mastra/workflows/run-store.ts';
import { folderVault } from '../../adapters/notes-folder/folder-vault.fixture.ts';
import type { DocumentCommands } from '../../core/process-engine/io/index.ts';
import { filesUnder, folderBackend } from '../../adapters/notes-folder/index.ts';
import { exportNotes, importNotes } from './vault-transfer.ts';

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

type CliRun = { code: number; out: string[]; err: string[] };

function cliPlace(root: string, store = new MemoryRunStore()) {
  const home = join(root, 'home');
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n`);
  const env = { HOME: home, SPEC_LOCK_DIR: join(root, 'locks'), PATH: process.env.PATH };
  return async (argv: string[]): Promise<CliRun> => {
    const out: string[] = [];
    const err: string[] = [];
    const deps = {
      store: () => store,
      env,
      cwd: root,
      print: (line: string) => out.push(line),
      warn: (line: string) => err.push(line),
    } as unknown as CliDeps;
    return { code: await main(argv, deps), out, err };
  };
}

describe('vault transfer', () => {
  it('vault transfer: export writes Tickets, Knowledge and Boards, and an import into an empty backend writes them back', async () => {
    const root = scratch();
    notesIn(join(root, 'from'), '# Analyst\n\n## Log\n');
    writeFileSync(join(root, 'from', 'loose.md'), 'not moved');
    const written = await exportNotes(folderOf(root, 'from'), join(root, 'copy'));
    expect(written.sort()).toEqual(
      ['Boards/Pipeline.md', 'Knowledge/Tickets/ZZ-6.md', `${TICKET}/01-analyst.md`, `${TICKET}/_index.md`].sort(),
    );
    expect(existsSync(join(root, 'copy', 'loose.md'))).toBe(false);
    await expect(exportNotes(folderOf(root, 'from'), join(root, 'copy'))).rejects.toThrow('already holds Tickets, Knowledge, Boards');

    mkdirSync(join(root, 'to'));
    const imported = await importNotes(folderOf(root, 'to'), join(root, 'copy'), false);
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
      await expect(importNotes(vault, join(root, 'copy'), false)).rejects.toThrow(
        `${TICKET} exists: nothing imported. --force replaces them`,
      );
      expect(readFileSync(join(place, TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n\nlocal\n');

      const forced = await importNotes(vault, join(root, 'copy'), true);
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
    const written = await exportNotes(folderOf(root, 'from'), join(root, 'copy'));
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
    await expect(importNotes(failing, join(root, 'copy'), true)).rejects.toThrow('nothing replaced');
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
    await expect(importNotes(folderOf(root, 'folder'), join(root, 'copy'), false)).rejects.toThrow(
      'Boards/Pipeline.md exists: nothing imported',
    );
    expect(existsSync(join(root, 'folder', TICKET))).toBe(false);
  });

  it('vault transfer: the backend cannot change while a run on it is open or suspended', async () => {
    const root = scratch();
    const store = new MemoryRunStore();
    const cli = cliPlace(root, store);
    const deps = { store: () => store, env: { HOME: join(root, 'home') }, cwd: root } as unknown as CliDeps;
    await store.put({ ...newSnapshot('ZZ-6', false), status: 'suspended', stop: 'clarify' });
    await store.put({ ...newSnapshot('ZZ-5', false), status: 'success' });
    expect(await notesChangeRefusal(deps, 'notes.backend', 'obsidian')).toBe(
      'config set notes.backend: refused, the notes backend is in use by an open or suspended run: ZZ-6',
    );
    expect(await notesChangeRefusal(deps, 'notes.folder', '/elsewhere')).toMatch(/: ZZ-6$/);
    expect(await notesChangeRefusal(deps, 'notes.backend', 'folder')).toBeUndefined();
    expect(await notesChangeRefusal(deps, 'limits.rounds', '3')).toBeUndefined();
    await store.put({ ...newSnapshot('ZZ-6', false), status: 'success' });
    expect(await notesChangeRefusal(deps, 'notes.backend', 'obsidian')).toBeUndefined();
    expect((await cli(['vault', 'reindex'])).code).toBe(0);
  });

  it('vault transfer: spec-run vault export and import on the configured backend', async () => {
    const root = scratch();
    const cli = cliPlace(root);
    notesIn(join(root, 'notes'), '# Analyst\n\nlocal\n');
    notesIn(join(root, 'copy'), '# Analyst\n\nimported\n');
    const refused = await cli(['vault', 'import', 'copy']);
    expect(refused.code).toBe(1);
    expect(refused.err).toEqual([`vault import: ${TICKET} exists: nothing imported. --force replaces them`]);
    writeFileSync(join(root, 'notes', 'Boards', 'Pipeline.md'), '## Backlog\n\n- [ ] a card\n');
    const forced = await cli(['vault', 'import', 'copy', '--force']);
    expect(forced.out).toEqual([
      `vault import: 4 notes into the folder backend from ${join(root, 'copy')}`,
      `vault import: replaced ${TICKET}`,
      'vault import: replaced Boards/Pipeline.md',
    ]);
    expect(filesUnder(join(root, 'notes')).filter((file) => file.includes('Imports'))).toEqual([]);
    const exported = await cli(['vault', 'export', 'out']);
    expect(exported.out).toEqual([`vault export: 4 notes from the folder backend to ${join(root, 'out')}`]);
    expect(readFileSync(join(root, 'out', TICKET, '01-analyst.md'), 'utf8')).toBe('# Analyst\n\nimported\n');
    expect((await cli(['vault', 'export'])).code).toBe(2);
    expect((await cli(['vault', 'reindex', '--force'])).code).toBe(2);
  });

  it('vault transfer: vault search over an index that cannot open names spec-run vault reindex', async () => {
    const root = scratch();
    const cli = cliPlace(root);
    notesIn(join(root, 'notes'), '# Analyst\n\nlocal\n');
    mkdirSync(join(root, 'home', '.local', 'state'), { recursive: true });
    writeFileSync(join(root, 'home', '.local', 'state', 'spec-run'), 'a file where the folder belongs');
    const searched = await cli(['vault', 'search', 'Analyst']);
    expect(searched.code).toBe(1);
    expect(searched.err.at(-1)).toMatch(/^vault search: the notes index failed: .+\. Run spec-run vault reindex$/);
  });
});
