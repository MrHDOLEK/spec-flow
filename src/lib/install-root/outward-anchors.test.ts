import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { INSTALL_ROOT, installPath } from './index.ts';

const SCANNED_FOLDERS = ['src', 'bin', 'scripts'].map((folder) => installPath(folder));
const INSTALL_ROOT_FOLDER = import.meta.dirname;
const ANCHOR = /import\.meta\.(url|dirname)/;
const PARENT_SEGMENT = /(['"`])\.\.\1/;
const DIRNAME_CALL = /\bdirname\(/g;

function sourceFiles(): string[] {
  return SCANNED_FOLDERS.flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => join(folder, file)),
  ).filter((path) => !path.startsWith(`${INSTALL_ROOT_FOLDER}/`));
}

function pointsOutward(line: string): boolean {
  const dirnameCalls = line.match(DIRNAME_CALL)?.length ?? 0;
  return PARENT_SEGMENT.test(line) || dirnameCalls >= 2 || line.includes('dirname(import.meta.dirname');
}

function outwardAnchors(): string[] {
  return sourceFiles().flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) => (ANCHOR.test(line) && pointsOutward(line) ? [`${relative(INSTALL_ROOT, path)}:${index + 1}`] : [])),
  );
}

it('install-root holds every outward anchor', () => {
  const found = outwardAnchors();

  expect(found).toEqual([]);
});
