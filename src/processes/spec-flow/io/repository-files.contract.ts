import { describe, expect, it } from 'vitest';
import { SPEC_CARD } from '../values/index.ts';
import type { RepositoryFiles } from './spec-flow-ports.ts';

export type RepositoryFilesUnderTest = {
  readonly files: RepositoryFiles;
  readonly folder: string;
};

const CARD_TEXT = `---\nid: ZZ-1\n---\n${SPEC_CARD}\n`;

export function repositoryFilesContract(name: string, setUp: () => RepositoryFilesUnderTest): void {
  describe(`repository files contract: ${name}`, () => {
    it('a file that was never written reads as undefined and is not there', () => {
      const { files, folder } = setUp();
      const path = `${folder}/missing.md`;

      const seen = { text: files.read(path), there: files.has(path) };

      expect(seen).toEqual({ text: undefined, there: false });
    });

    it('a written text reads back whole, and its file is there', () => {
      const { files, folder } = setUp();
      const path = `${folder}/page.md`;

      files.write(path, 'first\n\n');

      expect({ text: files.read(path), there: files.has(path) }).toEqual({ text: 'first\n\n', there: true });
    });

    it('a made folder is there', () => {
      const { files, folder } = setUp();
      const path = `${folder}/specs`;

      files.makeFolder(path);

      expect(files.has(path)).toBe(true);
    });

    it('specCards lists the markdown files under the root that hold the SPEC_CARD line, at any depth, in path order', () => {
      const { files, folder } = setUp();
      const root = `${folder}/specs`;
      files.makeFolder(`${root}/deep`);
      files.write(`${root}/ZZ-2-second.md`, CARD_TEXT);
      files.write(`${root}/deep/ZZ-1-first.md`, CARD_TEXT);
      files.write(`${root}/README.md`, 'no marker\n');
      files.write(`${root}/ZZ-3-text.txt`, CARD_TEXT);
      files.write(`${folder}/ZZ-4-outside.md`, CARD_TEXT);

      const cards = files.specCards(root);

      expect(cards).toEqual([`${root}/ZZ-2-second.md`, `${root}/deep/ZZ-1-first.md`]);
    });
  });
}
