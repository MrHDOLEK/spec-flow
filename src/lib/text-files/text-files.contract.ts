import { describe, expect, it } from 'vitest';
import type { TextFiles } from './index.ts';

export type FilesUnderTest = {
  readonly files: TextFiles;
  readonly pathOf: (name: string) => string;
};

const EXACT_TEXT = 'zażółć gęślą jaźń ✓\r\nsecond line\r\n\n\n';

export function textFilesContract(name: string, setUp: () => FilesUnderTest): void {
  describe(`text-files contract: ${name}`, () => {
    it('a file never written reads as undefined', () => {
      const { files, pathOf } = setUp();

      const text = files.read(pathOf('absent.md'));

      expect(text).toBeUndefined();
    });

    it('a read gives the text of the last write', () => {
      const { files, pathOf } = setUp();
      const path = pathOf('table.md');
      files.write(path, 'first');

      files.write(path, 'second');

      expect(files.read(path)).toBe('second');
    });

    it('a written text keeps its exact characters, line ends and trailing newlines', () => {
      const { files, pathOf } = setUp();
      const path = pathOf('exact.md');

      files.write(path, EXACT_TEXT);

      expect(files.read(path)).toBe(EXACT_TEXT);
    });
  });
}
