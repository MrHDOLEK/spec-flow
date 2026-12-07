import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Language } from '../core/process-engine/values/index.ts';
import { folderBackend } from '../vault-client/folder-vault.ts';
import { noteLockPath, type NoteLockPlace } from '../vault-client/note-lock.ts';
import { createClient } from '@libsql/client';
import { matchingStatement, NotesIndex, notesIndexFile } from './notes-index.ts';

const NOTE = 'Tickets/ZZ-1-a/04-developer.md';
const PAGE = 'Knowledge/Tickets/ZZ-1.md';
const opened: NotesIndex[] = [];
const roots: string[] = [];

afterEach(() => {
  for (const index of opened.splice(0)) index.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Place = { root: string; vault: string; file: string; lock: NoteLockPlace; staleLines: string[] };

function place(): Place {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-index-')));
  roots.push(root);
  const vault = join(root, 'vault');
  mkdirSync(join(vault, 'Tickets', 'ZZ-1-a'), { recursive: true });
  mkdirSync(join(vault, 'Knowledge', 'Tickets'), { recursive: true });
  writeFileSync(join(vault, NOTE), '# Developer\n\n## Work\n\nThe worktree of slice S8 holds the quality gates.\n\n## Log\n');
  writeFileSync(
    join(vault, PAGE),
    '---\nid: ZZ-1\ntopics:\n  - "[[notes-store]]"\nrelated: [ZZ-2]\n---\n# ZZ-1\n\nWorktrees and gates, see [[AG-8|the spec]].\n',
  );
  return { root, vault, file: notesIndexFile(join(root, 'home')), lock: { folder: join(root, 'locks'), vault: 'Manager', waitMs: 5 }, staleLines: [] };
}

function indexOf(at: Place, language: Language = 'en'): NotesIndex {
  const index = new NotesIndex({ file: at.file, root: at.vault, language, stale: (line) => at.staleLines.push(line) });
  opened.push(index);
  return index;
}

function backendOf(at: Place, index: NotesIndex) {
  return folderBackend({ root: at.vault, lock: at.lock, changes: index, search: index });
}

describe('notes index', () => {
  it('notes index: its own connection sets WAL and a busy timeout, and holds the four tables', async () => {
    const at = place();
    const index = indexOf(at);
    expect(at.file).toBe(join(at.root, 'home', '.local', 'state', 'spec-run', 'notes-index.db'));
    expect(await index.connectionSettings()).toEqual({ journalMode: 'wal', busyTimeout: 5000 });
    const tables = await index.tables();
    for (const table of ['note', 'note_words', 'note_text', 'note_link']) expect(tables).toContain(table);
    expect(await index.refresh()).toBe(2);
    expect(await index.links(PAGE)).toEqual(['topic notes-store', 'related ZZ-2', 'wikilink notes-store', 'wikilink AG-8']);
  });

  it('notes index: the search command answers from the index, like Obsidian, by substring and in a folder', async () => {
    const at = place();
    const index = indexOf(at);
    const backend = backendOf(at, index);
    expect(await backend.run('search', { query: 'QUALITY gates', path: 'Tickets' })).toBe(NOTE);
    expect(await backend.run('search', { query: 'gates', path: '' })).toBe([PAGE, NOTE].join('\n'));
    expect(await backend.run('search', { query: 'ality ga', path: 'Knowledge' })).toBe('No matches found.');
    expect(await backend.run('search', { query: '100%', path: '' })).toBe('No matches found.');
    rmSync(join(at.vault, NOTE));
    expect(await backend.run('search', { query: 'gates', path: '' })).toBe(PAGE);
  });

  it("notes index: a write changes the row inside the note's lock", async () => {
    const at = place();
    const index = indexOf(at);
    const seen: boolean[] = [];
    const watching = {
      changed: async (path: string) => {
        seen.push(existsSync(noteLockPath(at.lock, path)));
        await index.changed(path);
      },
      removed: async (path: string) => {
        seen.push(existsSync(noteLockPath(at.lock, path)));
        await index.removed(path);
      },
    };
    const backend = folderBackend({ root: at.vault, lock: at.lock, changes: watching, search: index });
    await index.refresh();
    await backend.run('append', { path: NOTE, content: 'a heliotrope line' });
    await backend.run('create', { path: 'Tickets/ZZ-1-a/05-qa.md', content: '# QA heliotrope' });
    await backend.run('delete', { path: 'Tickets/ZZ-1-a/05-qa.md' });
    expect(seen).toEqual([true, true, true]);
    expect(await index.refresh()).toBe(0);
    expect(await index.matching(['heliotrope'], '')).toEqual([NOTE]);
  });

  it('notes index: a note changed in an editor is found at the next search', async () => {
    const at = place();
    const index = indexOf(at);
    expect(await index.matching(['worktree'], 'Tickets')).toEqual([NOTE]);
    writeFileSync(join(at.vault, NOTE), '# Developer\n\nNow it names a marigold.\n');
    utimesSync(join(at.vault, NOTE), new Date(), new Date(Date.now() + 5000));
    expect(await index.matching(['worktree'], 'Tickets')).toEqual([]);
    expect(await index.matching(['marigold'], 'Tickets')).toEqual([NOTE]);
    expect((await index.ranked(['marigold']))[0]).toEqual({ path: NOTE, snippet: '# Developer Now it names a [marigold].' });
  });

  it('notes index: a ranked search stems English words, and Polish drops the diacritics', async () => {
    const at = place();
    const english = indexOf(at);
    expect((await english.ranked(['worktrees'])).map((hit) => hit.path).sort()).toEqual([PAGE, NOTE].sort());
    expect((await english.ranked(['work*'])).map((hit) => hit.path).sort()).toEqual([PAGE, NOTE].sort());
    expect(await english.ranked(['"quoted'])).toEqual([]);
    english.close();
    writeFileSync(join(at.vault, 'Tickets/ZZ-1-a/01-analyst.md'), '# Analityk\n\nŻółć i zadań dużo.\n');
    const polish = indexOf(at, 'pl');
    expect(polish.tokenizer).toBe('unicode61 remove_diacritics 2');
    expect((await polish.ranked(['zadan', 'DUZO'])).map((hit) => hit.path)).toEqual(['Tickets/ZZ-1-a/01-analyst.md']);
    expect((await polish.ranked(['worktrees'])).map((hit) => hit.path)).toEqual([PAGE]);
  });

  it('notes index: an index error never fails a note write, and the next search builds it again', async () => {
    const at = place();
    const index = indexOf(at);
    const backend = backendOf(at, index);
    await index.refresh();
    index.close();
    writeFileSync(at.file, 'not a database');
    rmSync(`${at.file}-wal`, { force: true });
    rmSync(`${at.file}-shm`, { force: true });
    expect(await backend.run('append', { path: NOTE, content: 'a saffron line' })).toBe('');
    expect(at.staleLines).toHaveLength(1);
    expect(at.staleLines[0]).toMatch(/^index stale: /);
    expect(existsSync(at.file)).toBe(false);
    expect(await backend.run('search', { query: 'saffron', path: 'Tickets' })).toBe(NOTE);
    expect(existsSync(at.file)).toBe(true);
  });

  it('notes index: a rebuild after the file is deleted gives the same hits', async () => {
    const at = place();
    const index = indexOf(at);
    const before = [await index.matching(['gates'], ''), (await index.ranked(['gates'])).map((hit) => hit.path)];
    rmSync(at.file);
    const again = indexOf(at);
    expect(await again.rebuild()).toBe(2);
    expect([await again.matching(['gates'], ''), (await again.ranked(['gates'])).map((hit) => hit.path)]).toEqual(before);
    expect(await index.matching(['gates'], '')).toEqual(before[0]);
  });

  it('notes index: Polish folds ł to l in the notes and the query, so zlozony finds złożony', async () => {
    const at = place();
    writeFileSync(join(at.vault, 'Tickets/ZZ-1-a/01-analyst.md'), '# Analityk\n\nZŁOŻONY plan, złożony z łąk.\n');
    const polish = indexOf(at, 'pl');
    expect((await polish.ranked(['zlozony'])).map((hit) => hit.path)).toEqual(['Tickets/ZZ-1-a/01-analyst.md']);
    expect((await polish.ranked(['złożony', 'LAK'])).map((hit) => hit.path)).toEqual(['Tickets/ZZ-1-a/01-analyst.md']);
  });

  it('notes index: a changed folding builds the index again, as a changed tokenizer does', async () => {
    const at = place();
    const first = indexOf(at, 'pl');
    expect(await first.refresh()).toBe(2);
    expect(await first.refresh()).toBe(0);
    first.close();
    const client = createClient({ url: `file:${at.file}` });
    await client.execute("UPDATE index_facts SET value = 'none' WHERE name = 'folding'");
    client.close();
    expect(await indexOf(at, 'pl').refresh()).toBe(2);
  });

  it('notes index: a search word free of % and _ uses the trigram index, and only the others are scanned', async () => {
    const at = place();
    const index = indexOf(at);
    writeFileSync(join(at.vault, 'Tickets/ZZ-1-a/05-qa.md'), '# QA\n\n50% of the gates_x passed.\n');
    expect(await index.matching(['50%', 'gates_x'], '')).toEqual(['Tickets/ZZ-1-a/05-qa.md']);
    expect(await index.matching(['5%'], '')).toEqual([]);
    const client = createClient({ url: `file:${at.file}` });
    const plan = async (words: string[], folder: string): Promise<string> => {
      const statement = matchingStatement(words, folder);
      const rows = await client.execute({ sql: `EXPLAIN QUERY PLAN ${statement.sql}`, args: statement.args });
      return rows.rows.map((row) => String(row.detail)).join(' | ');
    };
    try {
      expect(await plan(['saffron', 'gates'], 'Tickets')).toMatch(/SCAN note_text VIRTUAL TABLE INDEX 0:L0L0 /);
      expect(await plan(['saffron', '50%'], '')).toMatch(/SCAN note_text VIRTUAL TABLE INDEX 0:L0 /);
      expect(await plan(['50%'], '')).toMatch(/SCAN note_text VIRTUAL TABLE INDEX 0: /);
    } finally {
      client.close();
    }
  });

  it('notes index: a ranked search over a corrupt index file drops it and builds it again', async () => {
    const at = place();
    const index = indexOf(at);
    await index.refresh();
    index.close();
    writeFileSync(at.file, 'not a database');
    rmSync(`${at.file}-wal`, { force: true });
    rmSync(`${at.file}-shm`, { force: true });
    expect((await index.ranked(['gates'])).map((hit) => hit.path).sort()).toEqual([PAGE, NOTE].sort());
    expect(at.staleLines).toHaveLength(1);
    expect(at.staleLines[0]).toMatch(/^index stale: /);
  });

  it('notes index: a ranked search that fails again names spec-run vault reindex', async () => {
    const at = place();
    mkdirSync(join(at.root, 'home', '.local', 'state'), { recursive: true });
    writeFileSync(join(at.root, 'home', '.local', 'state', 'spec-run'), 'a file where the folder belongs');
    await expect(indexOf(at).ranked(['gates'])).rejects.toThrow(/^the notes index failed: .+\. Run spec-run vault reindex$/);
  });
});
