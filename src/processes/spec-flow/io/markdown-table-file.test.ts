import { describe, expect, it } from 'vitest';
import { MemoryTextFiles } from '../../../lib/text-files/text-files.fixture.ts';
import { alignFileTables } from './markdown-table-file.ts';

const PAGE = 'docs/page.md';

describe('markdown table file', () => {
  it('writes the aligned tables back and counts them', () => {
    const files = new MemoryTextFiles();
    files.write(PAGE, '| a | bb |\n|---|---|\n| ccc | d |\n');

    const tables = alignFileTables(files, PAGE);

    expect({ tables, text: files.read(PAGE) }).toEqual({ tables: 1, text: '| a   | bb  |\n| --- | --- |\n| ccc | d   |\n' });
  });

  it("a missing file fails with the words of node's open", () => {
    const files = new MemoryTextFiles();

    const align = () => alignFileTables(files, PAGE);

    expect(align).toThrow(`ENOENT: no such file or directory, open '${PAGE}'`);
  });
});
