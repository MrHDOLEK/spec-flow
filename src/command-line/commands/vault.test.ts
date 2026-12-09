import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { filesUnder } from '../../adapters/notes-folder/index.ts';
import { main } from '../../cli.ts';
import type { CliDeps } from './cli-command.ts';
import { command as vaultCommand, notesChangeRefusal } from './vault.ts';
import { memoryRunStore } from '../../processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import type { RunStore } from '../../processes/spec-flow/storage/index.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-transfer-')));
  roots.push(root);
  return root;
}

function folderNotesDeps(root: string, store: RunStore): CliDeps {
  const home = join(root, 'home');
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n`);
  const env = { HOME: home, SPEC_LOCK_DIR: join(root, 'locks'), PATH: process.env.PATH };
  return { store: () => store, claims: () => standInClaims(tmpdir()), env, cwd: root, print: () => {}, warn: () => {} } as unknown as CliDeps;
}

const TICKET = 'Tickets/ZZ-6-on-the-folder';

function notesIn(folder: string, analyst: string): void {
  mkdirSync(join(folder, TICKET), { recursive: true });
  mkdirSync(join(folder, 'Knowledge', 'Tickets'), { recursive: true });
  mkdirSync(join(folder, 'Boards'), { recursive: true });
  writeFileSync(join(folder, TICKET, '01-analyst.md'), analyst);
  writeFileSync(join(folder, TICKET, '_index.md'), '---\nid: ZZ-6\n---\n## Log\n');
  writeFileSync(join(folder, 'Knowledge', 'Tickets', 'ZZ-6.md'), '---\nid: ZZ-6\n---\n# ZZ-6\n');
  writeFileSync(join(folder, 'Boards', 'Pipeline.md'), '## Backlog\n');
}

type CliRun = { code: number; out: string[]; err: string[] };

function cliPlace(root: string) {
  const store = memoryRunStore();
  const home = join(root, 'home');
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n`);
  const env = { HOME: home, SPEC_LOCK_DIR: join(root, 'locks'), PATH: process.env.PATH };
  return async (argv: string[]): Promise<CliRun> => {
    const out: string[] = [];
    const err: string[] = [];
    const deps = {
      store: () => store,
      claims: () => standInClaims(tmpdir()),
      env,
      cwd: root,
      print: (line: string) => out.push(line),
      warn: (line: string) => err.push(line),
    } as unknown as CliDeps;
    return { code: await main(argv, deps), out, err };
  };
}

describe('vault', () => {
  it('vault transfer: the backend cannot change while a run on it is open or suspended', async () => {
    const root = scratch();
    const store = memoryRunStore();
    const folderDeps = folderNotesDeps(root, store);
    const deps = { store: () => store, claims: () => standInClaims(tmpdir()), env: { HOME: join(root, 'home') }, cwd: root } as unknown as CliDeps;
    await store.save({ ...freshSnapshot('ZZ-6', false), status: 'suspended', stop: 'clarify' });
    await store.save({ ...freshSnapshot('ZZ-5', false), status: 'success' });
    expect(await notesChangeRefusal(deps, 'notes.backend', 'obsidian')).toBe(
      'config set notes.backend: refused, the notes backend is in use by an open or suspended run: ZZ-6',
    );
    expect(await notesChangeRefusal(deps, 'notes.folder', '/elsewhere')).toMatch(/: ZZ-6$/);
    expect(await notesChangeRefusal(deps, 'notes.backend', 'folder')).toBeUndefined();
    expect(await notesChangeRefusal(deps, 'limits.rounds', '3')).toBeUndefined();
    await store.save({ ...freshSnapshot('ZZ-6', false), status: 'success' });
    expect(await notesChangeRefusal(deps, 'notes.backend', 'obsidian')).toBeUndefined();
    expect(await vaultCommand.run(['reindex'], folderDeps)).toBe(0);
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
