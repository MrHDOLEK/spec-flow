import { alignedMarkdown } from '../../../lib/markdown-sections/index.ts';
import type { TextFiles } from '../../../lib/text-files/index.ts';

const MISSING_FILE_CODE = 'ENOENT';

function missingFile(path: string): Error {
  return Object.assign(new Error(`${MISSING_FILE_CODE}: no such file or directory, open '${path}'`), { code: MISSING_FILE_CODE, syscall: 'open', path });
}

export function alignFileTables(files: TextFiles, path: string): number {
  const before = files.read(path);
  if (before === undefined) throw missingFile(path);
  const { text, tables } = alignedMarkdown(before);
  if (tables > 0) files.write(path, text);
  return tables;
}
