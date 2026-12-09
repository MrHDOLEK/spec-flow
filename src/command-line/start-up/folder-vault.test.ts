import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DocumentsBackend } from '../../core/process-engine/io/index.ts';
import { specFlowPorts, flowOnBackend } from './index.ts';
import { folderBackend, TRASH_FOLDER } from '../../adapters/notes-folder/index.ts';
import { noteLockPath, type NoteLockPlace } from '../../adapters/note-write-lock/index.ts';
import { installPath } from '../../lib/install-root/index.ts';

const NOTE = 'Tickets/ZZ-1-a/04-developer.md';
const FOLDER_VAULT = installPath('src', 'adapters', 'notes-folder', 'folder-vault.ts');
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(): { root: string; vault: string; lock: NoteLockPlace } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-folder-')));
  roots.push(root);
  const vault = join(root, 'vault');
  mkdirSync(join(vault, 'Tickets', 'ZZ-1-a'), { recursive: true });
  writeFileSync(join(vault, NOTE), '# Developer\n\n## Work\n\n## Log\n- 2026-12-05 10:00 — opened\n');
  return { root, vault, lock: { folder: join(root, 'locks'), vault: 'Manager', waitMs: 5 } };
}

function writerScript(root: string, vault: string, lock: NoteLockPlace, name: string, count: number): string {
  const script = join(root, `${name}.ts`);
  writeFileSync(
    script,
    [
      `import { folderBackend } from ${JSON.stringify(FOLDER_VAULT)};`,
      `const backend = folderBackend({ root: ${JSON.stringify(vault)}, lock: ${JSON.stringify(lock)} });`,
      `for (let n = 1; n <= ${count}; n += 1) {`,
      `  await backend.run('append', { path: ${JSON.stringify(NOTE)}, content: \`- 2026-12-05 10:00 — ${name} \${n}\` });`,
      '}',
    ].join('\n'),
  );
  return script;
}

function finished(script: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'ignore', 'inherit'] });
    child.once('error', reject);
    child.once('exit', resolve);
  });
}

describe('folder vault', () => {
  it('folder vault: the 7 commands answer as the plugin does', async () => {
    const { vault, lock } = scratch();
    const backend = folderBackend({ root: vault, lock });
    expect(backend.kind).toBe('folder');
    expect(await backend.run('read', { path: 'Nope.md' })).toBe('Error: File "Nope.md" not found.');
    expect(await backend.run('read', { path: NOTE })).toContain('## Log\n- 2026-12-05 10:00 — opened\n');

    expect(await backend.run('create', { path: 'Boards/Pipeline.md', content: '## Backlog' })).toBe('Created: Boards/Pipeline.md');
    expect(readFileSync(join(vault, 'Boards/Pipeline.md'), 'utf8')).toBe('## Backlog\n');
    expect(await backend.run('create', { path: 'Boards/Pipeline.md', content: 'again' })).toBe(
      'Error: File "Boards/Pipeline.md" already exists.',
    );
    expect(await backend.run('create', { path: 'Boards/pipeline.md', content: 'again', overwrite: true })).toBe(
      'Error: File "Boards/pipeline.md" already exists.',
    );
    expect(readdirSync(join(vault, 'Boards'))).toEqual(['Pipeline.md']);
    expect(await backend.run('create', { path: 'Boards/Pipeline.md', content: '## Done\\n', overwrite: true })).toBe(
      'Created: Boards/Pipeline.md',
    );
    expect(readFileSync(join(vault, 'Boards/Pipeline.md'), 'utf8')).toBe('## Done\\n\n');

    expect(await backend.run('append', { path: NOTE, content: '- 2026-12-05 10:01 — work written' })).toBe('');
    expect(readFileSync(join(vault, NOTE), 'utf8')).toMatch(/— opened\n- 2026-12-05 10:01 — work written\n$/);
    expect(await backend.run('append', { path: 'Tickets/none.md', content: 'x' })).toBe('Error: File "Tickets/none.md" not found.');

    expect(await backend.run('files', { folder: 'Tickets' })).toBe(NOTE);
    expect(await backend.run('folders', {})).toBe(['Boards', 'Tickets', 'Tickets/ZZ-1-a'].join('\n'));
    expect(await backend.run('search', { query: 'WORK written', path: 'Tickets' })).toBe(NOTE);
    expect(await backend.run('search', { query: 'work absent', path: 'Tickets' })).toBe('No matches found.');
    expect(await backend.run('search', { query: 'file:md', path: 'Boards' })).toBe('Boards/Pipeline.md');
    expect(await backend.run('search', { query: '', path: 'Boards' })).toBe('Error: Missing required parameter: query');

    expect(await backend.run('delete', { path: 'Boards/Pipeline.md' })).toBe('Moved to trash: Boards/Pipeline.md');
    expect(existsSync(join(vault, 'Boards/Pipeline.md'))).toBe(false);
    expect(readdirSync(join(vault, TRASH_FOLDER, 'Boards'))).toHaveLength(1);
    expect(await backend.run('delete', { path: 'Boards/Pipeline.md' })).toBe('Error: File "Boards/Pipeline.md" not found.');
    expect(await backend.run('files', { folder: '' })).toBe(NOTE);
  });

  it('folder vault: a path outside the folder or into a dot folder is refused', async () => {
    const { root, vault, lock } = scratch();
    writeFileSync(join(root, 'outside.md'), 'secret');
    const backend = folderBackend({ root: vault, lock });
    expect(await backend.run('read', { path: '../outside.md' })).toBe('Error: File "../outside.md" not found.');
    expect(await backend.run('read', { path: join(root, 'outside.md') })).toMatch(/not found/);
    expect(await backend.run('create', { path: '../x.md', content: 'x' })).toMatch(/outside the notes folder/);
    expect(await backend.run('create', { path: '.trash/x.md', content: 'x' })).toMatch(/outside the notes folder/);
    expect(existsSync(join(root, 'x.md'))).toBe(false);
  });

  it('folder vault: a write goes to a temporary file, then a rename, and leaves no temporary file', async () => {
    const { vault, lock } = scratch();
    const backend = folderBackend({ root: vault, lock });
    const before = statSync(join(vault, NOTE)).ino;
    await backend.run('append', { path: NOTE, content: '- 2026-12-05 10:02 — a line' });
    const afterAppend = statSync(join(vault, NOTE)).ino;
    expect(afterAppend).not.toBe(before);
    await backend.run('create', { path: NOTE, content: '# Developer\n\n## Log', overwrite: true });
    expect(statSync(join(vault, NOTE)).ino).not.toBe(afterAppend);
    expect(readdirSync(join(vault, 'Tickets', 'ZZ-1-a'), { withFileTypes: false })).toEqual(['04-developer.md']);
  });

  it("folder vault: a write waits for the note's lock", async () => {
    const { vault, lock } = scratch();
    const backend = folderBackend({ root: vault, lock });
    const held = noteLockPath(lock, NOTE);
    mkdirSync(held, { recursive: true });
    writeFileSync(join(held, 'pid'), String(process.pid));
    const writing = backend.run('append', { path: NOTE, content: '- 2026-12-05 10:03 — waited' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readFileSync(join(vault, NOTE), 'utf8')).not.toContain('waited');
    rmSync(held, { recursive: true });
    expect(await writing).toBe('');
    expect(readFileSync(join(vault, NOTE), 'utf8')).toContain('— waited\n');
    expect(existsSync(held)).toBe(false);
  });

  it('folder vault: a lock left by a dead process is taken over', async () => {
    const { vault, lock } = scratch();
    const backend = folderBackend({ root: vault, lock });
    const held = noteLockPath(lock, NOTE);
    mkdirSync(held, { recursive: true });
    writeFileSync(join(held, 'pid'), '999999');
    expect(await backend.run('append', { path: NOTE, content: '- 2026-12-05 10:04 — taken over' })).toBe('');
    expect(readFileSync(join(vault, NOTE), 'utf8')).toContain('— taken over\n');
  });

  it('folder vault: a read is tried once more, not five times', async () => {
    const { root, vault, lock } = scratch();
    const backend = folderBackend({ root: vault, lock });
    let reads = 0;
    const counted: DocumentsBackend = {
      kind: 'folder',
      run: async (command, params) => {
        if (command === 'read') reads += 1;
        return command === 'read' && reads === 1 ? '' : backend.run(command, params);
      },
    };
    const env = { HOME: root, SPEC_LOCK_DIR: lock.folder };
    const ports = await flowOnBackend(await specFlowPorts({ commands: counted, cwd: root, env }), counted, 0);
    expect(await ports.documents.read(NOTE, /^## Log$/m)).toContain('— opened');
    expect(reads).toBe(2);
    reads = 0;
    await expect(ports.documents.read(NOTE, /^## Absent$/m)).rejects.toThrow(`vault read of ${NOTE} lacks '^## Absent$' after 2 tries`);
    expect(reads).toBe(2);
  });

  it('folder vault: two writers keep 200 lines', async () => {
    const { root, vault, lock } = scratch();
    const first = writerScript(root, vault, lock, 'first', 100);
    const second = writerScript(root, vault, lock, 'second', 100);
    expect(await Promise.all([finished(first), finished(second)])).toEqual([0, 0]);
    const lines = readFileSync(join(vault, NOTE), 'utf8').split('\n');
    for (const name of ['first', 'second']) {
      const numbers = lines.filter((line) => line.includes(`— ${name} `)).map((line) => Number(line.split(' ').at(-1)));
      expect(numbers).toEqual(Array.from({ length: 100 }, (_, index) => index + 1));
    }
  }, 60000);
});
