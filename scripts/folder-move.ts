import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Project, type ts } from 'ts-morph';
import { installPath } from '../src/lib/install-root/index.ts';

type MovedFile = { readonly from: string; readonly to: string };

const IMPORT_LINE = /\bfrom\s+['"][^'"]+['"]|^\s*import\s+['"][^'"]+['"]|\bimport\s*\(\s*['"][^'"]+['"]\s*\)/;
const KEEP_ENDINGS: ts.UserPreferences = { importModuleSpecifierEnding: 'auto', importModuleSpecifierPreference: 'relative' };

function filesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((entry) => filesUnder(join(path, entry)));
}

function movedFiles(from: string, to: string): MovedFile[] {
  return filesUnder(from).map((file) => ({ from: file, to: join(to, relative(from, file)) }));
}

function withChanges(text: string, changes: readonly ts.TextChange[]): string {
  return [...changes]
    .sort((left, right) => right.span.start - left.span.start)
    .reduce((current, change) => current.slice(0, change.span.start) + change.newText + current.slice(change.span.start + change.span.length), text);
}

function onlyImportLines(before: string, after: string): boolean {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  if (oldLines.length !== newLines.length) return false;
  return oldLines.every((line, at) => line === newLines[at] || (IMPORT_LINE.test(line) && IMPORT_LINE.test(newLines[at] ?? '')));
}

function removeEmptyFolders(folder: string): void {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return;
  for (const entry of readdirSync(folder)) removeEmptyFolders(join(folder, entry));
  if (readdirSync(folder).length === 0) rmdirSync(folder);
}

export function moveFolder(root: string, from: string, to: string): { readonly importsOnly: string[] } {
  const oldPath = resolve(root, from);
  const newPath = resolve(root, to);
  if (!existsSync(oldPath)) throw new Error(`folder-move: ${from} does not exist`);
  const moves = movedFiles(oldPath, newPath);
  const taken = moves.filter((move) => existsSync(move.to));
  if (taken.length > 0) throw new Error(`folder-move: ${taken.map((move) => relative(root, move.to)).join(', ')} already exists`);
  const project = new Project({ tsConfigFilePath: join(root, 'tsconfig.json') });
  const edits = project.getLanguageService().compilerObject.getEditsForFileRename(oldPath, newPath, {}, KEEP_ENDINGS);
  const finalPath = (file: string) => moves.find((move) => move.from === file)?.to ?? file;
  const importsOnly: string[] = [];
  for (const edit of edits) {
    const before = readFileSync(edit.fileName, 'utf8');
    const after = withChanges(before, edit.textChanges);
    if (after === before) continue;
    writeFileSync(edit.fileName, after);
    if (onlyImportLines(before, after)) importsOnly.push(relative(root, finalPath(edit.fileName)));
  }
  const edited = new Set(edits.map((edit) => edit.fileName));
  for (const move of moves) {
    mkdirSync(dirname(move.to), { recursive: true });
    renameSync(move.from, move.to);
    if (!edited.has(move.from)) importsOnly.push(relative(root, move.to));
  }
  removeEmptyFolders(oldPath);
  return { importsOnly: [...new Set(importsOnly)].sort() };
}

export function updatedList(listed: readonly string[], from: string, to: string, importsOnly: readonly string[]): string[] {
  const moved = (path: string) => (path === from ? to : path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path);
  return [...new Set([...listed.map(moved), ...importsOnly])].sort();
}

function listedPaths(list: string): string[] {
  return existsSync(list) ? readFileSync(list, 'utf8').split('\n').filter((line) => line !== '') : [];
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'imports-only': { type: 'string' }, root: { type: 'string' } } });
  const [from, to] = positionals;
  const list = values['imports-only'];
  if (from === undefined || to === undefined || positionals.length !== 2 || list === undefined) {
    throw new Error('folder-move: usage is node scripts/folder-move.ts <old folder> <new folder> --imports-only <list file> [--root <repository>]');
  }
  const root = values.root ?? installPath();
  const { importsOnly } = moveFolder(root, from, to);
  const listed = updatedList(listedPaths(list), relative(root, resolve(root, from)), relative(root, resolve(root, to)), importsOnly);
  writeFileSync(list, listed.length > 0 ? `${listed.join('\n')}\n` : '');
  process.stdout.write(`folder-move: ${from} -> ${to}, ${importsOnly.length} files with import changes only\n`);
}
