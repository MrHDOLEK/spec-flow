import { lstatSync, readdirSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { join, relative } from 'node:path';
import type { StepContextSource } from '../../core/process-engine/io/index.ts';
import type { ContextPart, PartOptions, PlaceFacts } from '../../core/process-engine/values/index.ts';
import { isMarkdownFile, withinDepth } from './spec-kit-layout.ts';

const LARGEST_FILE_BYTES = 256 * 1024;

function folderOf(options: PartOptions, fallback: string): string {
  return typeof options.folder === 'string' && options.folder !== '' ? options.folder : fallback;
}

function entryOf(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

function linkFree(root: string, path: string): boolean {
  try {
    return realpathSync(join(root, path)) === join(realpathSync(root), path);
  } catch {
    return false;
  }
}

function readableFile(root: string, path: string): boolean {
  const entry = entryOf(join(root, path));
  return entry?.isFile() === true && entry.size <= LARGEST_FILE_BYTES && linkFree(root, path);
}

function markdownFiles(root: string, folder: string): readonly string[] {
  if (entryOf(join(root, folder))?.isDirectory() !== true) return [];
  return readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
    .map((path) => join(folder, path))
    .filter((path) => isMarkdownFile(path) && withinDepth(path, folder) && readableFile(root, path))
    .sort();
}

export function specKitSource(key: string, folder: string): StepContextSource {
  return {
    key,
    traits: { carriesPlanText: true },
    async read(options: PartOptions, place: PlaceFacts): Promise<readonly ContextPart[]> {
      const kit = folderOf(options, folder);
      return markdownFiles(place.workingFolder, kit).map((path) => ({
        title: relative(kit, path),
        text: readFileSync(join(place.workingFolder, path), 'utf8'),
        origin: path,
      }));
    },
    describe: () => ({ title: key, lines: [`the Markdown files of ${folder} in the working folder, at the start of a turn`], parts: [] }),
  };
}
