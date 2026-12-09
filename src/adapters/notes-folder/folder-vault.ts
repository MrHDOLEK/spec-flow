import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import type { DocumentsBackend, DocumentCommand, DocumentParams } from '../../core/process-engine/io/index.ts';
import { type NoteLockPlace, withNoteLock } from '../note-write-lock/index.ts';

export const TRASH_FOLDER = '.trash';
export const NO_MATCHES = 'No matches found.';
export const NO_QUERY = 'Error: Missing required parameter: query';
const MARKDOWN_ONLY = 'file:md';

export type NoteSearch = {
  matching(words: string[], folder: string): Promise<string[]>;
};

export type NoteChanges = {
  changed(path: string): Promise<void>;
  removed(path: string): Promise<void>;
};

export type FolderBackendOptions = {
  root: string;
  lock: NoteLockPlace;
  changes?: NoteChanges;
  search?: NoteSearch;
};

function text(params: DocumentParams, name: string): string {
  const value = params[name];
  return typeof value === 'string' ? value : '';
}

export function notFoundAnswer(path: string): string {
  return `Error: File "${path}" not found.`;
}

function visible(name: string): boolean {
  return !name.startsWith('.');
}

function entriesOf(folder: string): string[] {
  try {
    return readdirSync(folder).filter(visible);
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function filesUnder(folder: string): string[] {
  if (isFile(folder)) return [folder];
  return entriesOf(folder).flatMap((entry) => filesUnder(join(folder, entry)));
}

function foldersUnder(folder: string): string[] {
  return entriesOf(folder)
    .filter((entry) => isFolder(join(folder, entry)))
    .flatMap((entry) => [join(folder, entry), ...foldersUnder(join(folder, entry))]);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameNameInFolder(target: string, caseBlind: boolean): string | undefined {
  const name = caseBlind ? basename(target).toLowerCase() : basename(target);
  return entriesOf(dirname(target)).find(
    (entry) => (caseBlind ? entry.toLowerCase() : entry) === name && isFile(join(dirname(target), entry)),
  );
}

export function replaceFile(target: string, content: string): void {
  mkdirSync(dirname(target), { recursive: true });
  const temporary = join(dirname(target), `.${basename(target)}.${process.pid}.${Date.now().toString(36)}.tmp`);
  try {
    writeFileSync(temporary, content);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function withFinalNewline(content: string): string {
  return content.endsWith('\n') ? content : `${content}\n`;
}

export function folderBackend(options: FolderBackendOptions): DocumentsBackend {
  const root = resolve(options.root);
  const listed = (paths: string[]): string => paths.map((path) => relative(root, path)).sort(byteOrder).join('\n');
  const inside = (path: string): string | undefined => {
    if (!path || isAbsolute(path)) return undefined;
    const target = normalize(join(root, path));
    return target.startsWith(`${root}${sep}`) && !relative(root, target).split(sep).some((part) => part.startsWith('.'))
      ? target
      : undefined;
  };
  const locked = <T>(path: string, work: () => Promise<T>): Promise<T> => withNoteLock(options.lock, path, work);
  const told = async (tell: ((path: string) => Promise<void>) | undefined, path: string): Promise<void> => {
    try {
      await tell?.(path);
    } catch {
      return;
    }
  };
  const changed = (path: string): Promise<void> => told(options.changes?.changed.bind(options.changes), path);
  const removed = (path: string): Promise<void> => told(options.changes?.removed.bind(options.changes), path);
  const scanned = (folder: string, words: string[]): string[] =>
    filesUnder(folder).filter((file) => {
      const content = readFileSync(file, 'utf8').toLowerCase();
      return words.every((word) => content.includes(word.toLowerCase()));
    });
  const indexed = async (folder: string, words: string[]): Promise<string[]> => {
    if (!options.search) return scanned(folder, words);
    try {
      const prefix = folder === root ? '' : relative(root, folder);
      return (await options.search.matching(words, prefix)).map((path) => join(root, path));
    } catch {
      return scanned(folder, words);
    }
  };

  const commands: Record<DocumentCommand, (params: DocumentParams) => Promise<string>> = {
    async read(params) {
      const path = text(params, 'path');
      const target = inside(path);
      if (!target || sameNameInFolder(target, false) === undefined) return notFoundAnswer(path);
      return readFileSync(target, 'utf8');
    },

    async create(params) {
      const path = text(params, 'path');
      const target = inside(path);
      if (!target) return `Error: the path "${path}" is outside the notes folder`;
      return locked(path, async () => {
        const existing = sameNameInFolder(target, true);
        if (existing !== undefined && (params.overwrite !== true || existing !== basename(target))) {
          return `Error: File "${path}" already exists.`;
        }
        replaceFile(target, withFinalNewline(text(params, 'content')));
        await changed(path);
        return `Created: ${path}`;
      });
    },

    async delete(params) {
      const path = text(params, 'path');
      const target = inside(path);
      if (!target) return notFoundAnswer(path);
      return locked(path, async () => {
        if (sameNameInFolder(target, false) === undefined) return notFoundAnswer(path);
        const trashed = join(root, TRASH_FOLDER, `${path.replace(/\.md$/, '')}.${Date.now().toString(36)}.md`);
        mkdirSync(dirname(trashed), { recursive: true });
        renameSync(target, trashed);
        await removed(path);
        return `Moved to trash: ${path}`;
      });
    },

    async append(params) {
      const path = text(params, 'path');
      const target = inside(path);
      if (!target) return notFoundAnswer(path);
      return locked(path, async () => {
        if (sameNameInFolder(target, false) === undefined) return notFoundAnswer(path);
        const current = readFileSync(target, 'utf8');
        replaceFile(target, `${withFinalNewline(current)}${withFinalNewline(text(params, 'content'))}`);
        await changed(path);
        return '';
      });
    },

    async search(params) {
      const query = text(params, 'query').trim();
      if (!query) return NO_QUERY;
      const folderPath = text(params, 'path');
      const folder = folderPath ? inside(folderPath) : root;
      if (!folder || !existsSync(folder)) return NO_MATCHES;
      const found =
        query === MARKDOWN_ONLY
          ? filesUnder(folder).filter((file) => file.endsWith('.md'))
          : await indexed(folder, query.split(/\s+/));
      return found.length > 0 ? listed(found) : NO_MATCHES;
    },

    async files(params) {
      const folderPath = text(params, 'folder');
      const folder = folderPath ? inside(folderPath) : root;
      return folder ? listed(filesUnder(folder)) : '';
    },

    async folders() {
      return listed(foldersUnder(root));
    },
  };

  return {
    kind: 'folder',
    run: (command, params) => commands[command](params),
  };
}
