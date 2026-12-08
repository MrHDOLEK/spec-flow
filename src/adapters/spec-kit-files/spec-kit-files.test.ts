import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryDocuments } from '../../core/process-engine/io/documents.fixture.ts';
import { MemoryVersionHistory } from '../../core/process-engine/io/version-history.fixture.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { specKitArchive } from './spec-kit-archive.ts';
import { specKitSource } from './spec-kit-source.ts';

const FOLDER = '.specify';
const PLACE = { subjectKey: 'ZZ-1', workingFolder: '/work', branch: 'ZZ-1', indexDocument: 'Tickets/ZZ-1/_index.md' };
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function workPlace(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-kit-'));
  folders.push(folder);
  mkdirSync(join(folder, FOLDER, 'memory'), { recursive: true });
  writeFileSync(join(folder, FOLDER, 'memory', 'constitution.md'), text);
  writeFileSync(join(folder, FOLDER, 'memory', 'notes.txt'), 'not Markdown');
  return folder;
}

describe('spec kit files', () => {
  it('the source reads the Markdown files of the working folder of each execution, and only those', async () => {
    const source = specKitSource('spec-kit', FOLDER);
    const first = workPlace('first rules');
    const second = workPlace('second rules');

    const read = await Promise.all([first, second].map((workingFolder) => source.read({}, { ...PLACE, workingFolder })));

    expect(read.map((parts) => parts.map((part) => [part.origin, part.text]))).toEqual([
      [['.specify/memory/constitution.md', 'first rules']],
      [['.specify/memory/constitution.md', 'second rules']],
    ]);
  });

  it('the source skips a symbolic link, so a file out of the working folder never reaches a turn', async () => {
    const outside = workPlace('outside secret');
    const workingFolder = workPlace('own rules');
    symlinkSync(join(outside, FOLDER, 'memory', 'constitution.md'), join(workingFolder, FOLDER, 'memory', 'linked.md'));
    symlinkSync(join(outside, FOLDER, 'memory'), join(workingFolder, FOLDER, 'linked-folder'));

    const read = await specKitSource('spec-kit', FOLDER).read({}, { ...PLACE, workingFolder });

    expect(read.map((part) => part.origin)).toEqual(['.specify/memory/constitution.md']);
  });

  it('the source skips a linked Spec Kit folder', async () => {
    const outside = workPlace('outside secret');
    const workingFolder = mkdtempSync(join(tmpdir(), 'spec-kit-'));
    folders.push(workingFolder);
    symlinkSync(join(outside, FOLDER), join(workingFolder, FOLDER));

    const read = await specKitSource('spec-kit', FOLDER).read({}, { ...PLACE, workingFolder });

    expect(read).toEqual([]);
  });

  it('the source skips a Markdown file over 256 KiB', async () => {
    const workingFolder = workPlace('own rules');
    writeFileSync(join(workingFolder, FOLDER, 'memory', 'large.md'), 'x'.repeat(256 * 1024 + 1));

    const read = await specKitSource('spec-kit', FOLDER).read({}, { ...PLACE, workingFolder });

    expect(read.map((part) => part.origin)).toEqual(['.specify/memory/constitution.md']);
  });

  it('the archive copies the committed Markdown files through the redactor into the chosen place, and links its page from the index', async () => {
    const history = new MemoryVersionHistory('/work', 'ZZ-1');
    history.change('.specify/memory/constitution.md', 'Rules. Token ghp_abcdefghijklmnopqrstuvwxyz0123.');
    await history.commitPaths('/work', ['.specify/memory/constitution.md'], 'close');
    const documents = new MemoryDocuments({ 'Tickets/ZZ-1/_index.md': '# ZZ-1' });
    const archive = specKitArchive({ key: 'spec-kit-archive', folder: FOLDER, place: 'Knowledge/Spec Kit', redactor: new SecretRedactor() })({ documents, history });

    const report = await archive.after({ facts: { archivePlace: 'Knowledge/Kits' }, options: { to: 'archivePlace' }, place: PLACE });

    expect(report).toEqual({ kind: 'done', line: '1 files archived to Knowledge/Kits/ZZ-1', paths: ['Knowledge/Kits/ZZ-1/memory/constitution.md', 'Knowledge/Kits/ZZ-1.md'] });
    expect(await documents.run('read', { path: 'Knowledge/Kits/ZZ-1/memory/constitution.md' })).toBe('Rules. Token [secret: ghp_].');
    expect(await documents.run('read', { path: 'Tickets/ZZ-1/_index.md' })).toBe('# ZZ-1\n- Spec Kit archive: [[Knowledge/Kits/ZZ-1]]');
  });

  it('the archive passes the index link and its report line through the redactor', async () => {
    const history = new MemoryVersionHistory('/work', 'ZZ-1');
    history.change('.specify/memory/constitution.md', 'Rules.');
    await history.commitPaths('/work', ['.specify/memory/constitution.md'], 'close');
    const documents = new MemoryDocuments({ 'Tickets/ZZ-1/_index.md': '# ZZ-1' });
    const archive = specKitArchive({ key: 'spec-kit-archive', folder: FOLDER, place: 'Knowledge/Spec Kit', redactor: new SecretRedactor() })({ documents, history });
    const place = 'Knowledge/ghp_abcdefghijklmnopqrstuvwxyz0123';

    const report = await archive.after({ facts: { archivePlace: place }, options: { to: 'archivePlace' }, place: PLACE });

    expect(report).toMatchObject({ kind: 'done', line: '1 files archived to Knowledge/[secret: ghp_]/ZZ-1' });
    expect(await documents.run('read', { path: 'Tickets/ZZ-1/_index.md' })).toBe('# ZZ-1\n- Spec Kit archive: [[Knowledge/[secret: ghp_]/ZZ-1]]');
  });
});
