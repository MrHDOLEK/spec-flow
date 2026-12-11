import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { notesFrom, type NotesSettings } from './notes-backends.ts';
import { specFlowPorts } from './spec-flow-parts.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type LockPlace = { root: string; locks: string; notes: NotesSettings };

function lockPlace(): LockPlace {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vault-locks-')));
  folders.push(root);
  const notes: NotesSettings = { backend: 'folder', vault: 'Work', folder: join(root, 'notes') };
  mkdirSync(join(root, 'notes', 'Boards'), { recursive: true });
  return { root, locks: join(root, 'locks'), notes };
}

async function heldLocks(place: LockPlace, vault: Record<string, string>): Promise<string[]> {
  const env = { HOME: place.root, SPEC_LOCK_DIR: place.locks, ...vault };
  const ports = await specFlowPorts({ commands: { run: async () => '' }, cwd: place.root, env, notes: () => place.notes });
  const board = await ports.locks.board(async () => readdirSync(place.locks).filter((name) => name.startsWith('board-') && name.endsWith('.lock')));
  const configured = await notesFrom(place.notes, 'en', { home: place.root, cwd: place.root, env, key: async () => '' });
  await configured.backend.run('create', { path: 'Boards/Pipeline.md', content: '# Pipeline\n' });
  return [...board, ...readdirSync(place.locks).filter((name) => name.startsWith('notes-'))];
}

describe('board lock: the locks take the vault the run writes', () => {
  it('names the board lock and the note locks after notes.vault', async () => {
    const locks = await heldLocks(lockPlace(), {});

    expect(locks).toEqual(['board-Work.lock', 'notes-Work']);
  });

  it('names them after SPEC_VAULT when it is set', async () => {
    const locks = await heldLocks(lockPlace(), { SPEC_VAULT: 'Other' });

    expect(locks).toEqual(['board-Other.lock', 'notes-Other']);
  });
});
