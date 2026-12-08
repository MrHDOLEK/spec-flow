import { alignedMarkdown } from '../../../lib/markdown-sections/index.ts';
import { ImmediatePipeline } from '../../../lib/pipeline/index.ts';
import type { TextFiles } from '../../../lib/text-files/index.ts';

const MISSING_FILE_CODE = 'ENOENT';

type AlignedFile = { readonly path: string; readonly text: string; readonly tables: number };

function missingFile(path: string): Error {
  return Object.assign(new Error(`${MISSING_FILE_CODE}: no such file or directory, open '${path}'`), { code: MISSING_FILE_CODE, syscall: 'open', path });
}

function tableAlignPipeline(files: TextFiles): ImmediatePipeline<string, number> {
  return ImmediatePipeline.of({
    name: 'text read',
    apply: (path: string) => {
      const before = files.read(path);
      if (before === undefined) throw missingFile(path);
      return { path, before };
    },
  })
    .pipe({ name: 'tables aligned', apply: ({ path, before }): AlignedFile => ({ path, ...alignedMarkdown(before) }) })
    .pipe({
      name: 'text written',
      apply: ({ path, text, tables }: AlignedFile): number => {
        if (tables > 0) files.write(path, text);
        return tables;
      },
    });
}

export function alignFileTables(files: TextFiles, path: string): number {
  return tableAlignPipeline(files).run(path);
}
