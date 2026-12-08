import { describe, expect, it } from 'vitest';
import type { VersionHistory } from './version-history.port.ts';

export type HistoryUnderTest = {
  readonly history: VersionHistory;
  readonly repository: string;
  readonly outside: string;
  readonly copyPath: (branch: string) => string;
  readonly change: (path: string, text: string) => Promise<void>;
};

const FIRST_BRANCH = 'main';
const CHANGED_FOLDER = 'pages';
const CHANGED_FILE = `${CHANGED_FOLDER}/alpha.md`;
const CHANGED_TEXT = '# Alpha\n\nbody\n';
const COPY_BRANCH = 'feature-1';

export function versionHistoryContract(name: string, setUp: () => Promise<HistoryUnderTest>): void {
  describe(`version history contract: ${name}`, () => {
    it('a folder inside a repository has its top folder and its branch', async () => {
      const { history, repository } = await setUp();

      const place = await history.placeOf(repository);

      expect(place).toEqual({ top: repository, branch: FIRST_BRANCH });
    });

    it('a folder outside every repository has no place', async () => {
      const { history, outside } = await setUp();

      const place = await history.placeOf(outside);

      expect(place).toBeUndefined();
    });

    it('a repository without a remote has main as its default branch', async () => {
      const { history, repository } = await setUp();

      const branch = await history.defaultBranch(repository);

      expect(branch).toBe(FIRST_BRANCH);
    });

    it('a commit of changed paths leaves no change behind', async () => {
      const { history, repository, change } = await setUp();
      await change(CHANGED_FILE, CHANGED_TEXT);

      const refusal = await history.commitPaths(repository, [CHANGED_FILE], 'docs: add alpha');

      expect(refusal).toBeUndefined();
      await expect(history.hasChanges(repository, [CHANGED_FILE])).resolves.toBe(false);
    });

    it('a commit of paths without changes is no refusal', async () => {
      const { history, repository } = await setUp();

      const refusal = await history.commitPaths(repository, [CHANGED_FILE], 'docs: nothing');

      expect(refusal).toBeUndefined();
    });

    it('an added working copy is listed after the first one and shares its common folder', async () => {
      const { history, repository, copyPath } = await setUp();
      const copy = copyPath(COPY_BRANCH);

      const refusal = await history.addWorkingCopy(repository, COPY_BRANCH, copy);

      expect(refusal).toBeUndefined();
      await expect(history.workingCopies(repository)).resolves.toEqual([
        { path: repository, branch: FIRST_BRANCH },
        { path: copy, branch: COPY_BRANCH },
      ]);
      await expect(history.commonFolder(copy)).resolves.toBe(await history.commonFolder(repository));
    });

    it('a second working copy of the same branch is refused', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));

      const refusal = await history.addWorkingCopy(repository, COPY_BRANCH, copyPath('again'));

      expect(refusal).toEqual(expect.any(String));
    });

    it('a removed working copy is no longer listed', async () => {
      const { history, repository, copyPath } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);

      const refusal = await history.removeWorkingCopy(repository, copy);

      expect(refusal).toBeUndefined();
      await expect(history.workingCopies(repository)).resolves.toEqual([{ path: repository, branch: FIRST_BRANCH }]);
    });

    it('the branches are listed by name, with the branch of an added working copy', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));

      const branches = await history.branches(repository);

      expect(branches).toEqual([COPY_BRANCH, FIRST_BRANCH]);
    });

    it('a committed file is listed in its folder at its branch', async () => {
      const { history, repository, change } = await setUp();
      await change(CHANGED_FILE, CHANGED_TEXT);
      await history.commitPaths(repository, [CHANGED_FILE], 'docs: add alpha');

      const files = await history.filesAt(repository, FIRST_BRANCH, CHANGED_FOLDER);

      expect(files).toEqual([CHANGED_FILE]);
    });

    it('the files at a branch name a subfolder once, by its path, beside the files of the folder', async () => {
      const { history, repository, change } = await setUp();
      const nested = `${CHANGED_FOLDER}/deeper/beta.md`;
      await change(CHANGED_FILE, CHANGED_TEXT);
      await change(nested, CHANGED_TEXT);
      await history.commitPaths(repository, [CHANGED_FILE, nested], 'docs: add alpha and beta');

      const files = await history.filesAt(repository, FIRST_BRANCH, CHANGED_FOLDER);

      expect(files).toEqual([CHANGED_FILE, `${CHANGED_FOLDER}/deeper`]);
    });

    it('a committed file reads back at its branch without its trailing line breaks', async () => {
      const { history, repository, change } = await setUp();
      await change(CHANGED_FILE, CHANGED_TEXT);
      await history.commitPaths(repository, [CHANGED_FILE], 'docs: add alpha');

      const text = await history.fileAt(repository, FIRST_BRANCH, CHANGED_FILE);

      expect(text).toBe('# Alpha\n\nbody');
    });
  });
}
