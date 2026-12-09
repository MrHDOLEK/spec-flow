import { describe, expect, it } from 'vitest';
import type { VersionHistory } from './version-history.port.ts';

export type HistoryUnderTest = {
  readonly history: VersionHistory;
  readonly repository: string;
  readonly outside: string;
  readonly copyPath: (branch: string) => string;
  readonly change: (path: string, text: string, folder?: string) => Promise<void>;
};

const FIRST_BRANCH = 'main';
const CHANGED_FOLDER = 'pages';
const CHANGED_FILE = `${CHANGED_FOLDER}/alpha.md`;
const CHANGED_TEXT = '# Alpha\n\nbody\n';
const COPY_BRANCH = 'feature-1';
const LATER_BRANCH = 'feature-2';
const CHECKED_OUT = 'HEAD';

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

    it('a branch exists once a working copy adds it, and an unknown name does not', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));

      const known = await Promise.all([FIRST_BRANCH, COPY_BRANCH, 'unknown'].map((branch) => history.branchExists(repository, branch)));

      expect(known).toEqual([true, true, false]);
    });

    it('a branch without a commit of its own is an ancestor of its start', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));

      const ancestor = await history.isAncestor(repository, COPY_BRANCH, FIRST_BRANCH);

      expect(ancestor).toBe(true);
    });

    it('a branch with a commit of its own is no ancestor of its start', async () => {
      const { history, repository, copyPath, change } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);
      await change(CHANGED_FILE, CHANGED_TEXT, copy);
      await history.commitPaths(copy, [CHANGED_FILE], 'docs: add alpha');

      const ancestor = await history.isAncestor(repository, COPY_BRANCH, FIRST_BRANCH);

      expect(ancestor).toBe(false);
    });

    it('the start of a branch stays its ancestor after a commit of its own', async () => {
      const { history, repository, copyPath, change } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);
      await change(CHANGED_FILE, CHANGED_TEXT, copy);
      await history.commitPaths(copy, [CHANGED_FILE], 'docs: add alpha');

      const ancestor = await history.isAncestor(repository, FIRST_BRANCH, COPY_BRANCH);

      expect(ancestor).toBe(true);
    });

    it('HEAD names the branch that the given folder has checked out', async () => {
      const { history, repository, copyPath, change } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);
      await change(CHANGED_FILE, CHANGED_TEXT, copy);
      await history.commitPaths(copy, [CHANGED_FILE], 'docs: add alpha');

      const ancestors = await Promise.all([copy, repository].map((folder) => history.isAncestor(folder, COPY_BRANCH, CHECKED_OUT)));

      expect(ancestors).toEqual([true, false]);
    });

    it('a working copy added from a branch starts at that branch', async () => {
      const { history, repository, copyPath, change } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);
      await change(CHANGED_FILE, CHANGED_TEXT, copy);
      await history.commitPaths(copy, [CHANGED_FILE], 'docs: add alpha');

      const refusal = await history.addWorkingCopy(repository, LATER_BRANCH, copyPath(LATER_BRANCH), COPY_BRANCH);

      expect(refusal).toBeUndefined();
      await expect(history.isAncestor(repository, COPY_BRANCH, LATER_BRANCH)).resolves.toBe(true);
    });

    it('a working copy of a branch that exists without one is not added again', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));
      await history.removeWorkingCopy(repository, copyPath(COPY_BRANCH));

      const refusal = await history.addWorkingCopy(repository, COPY_BRANCH, copyPath('again'));

      expect(refusal).toEqual(expect.any(String));
      await expect(history.workingCopies(repository)).resolves.toEqual([{ path: repository, branch: FIRST_BRANCH }]);
    });

    it('a branch that a working copy holds is not checked out into a second one', async () => {
      const { history, repository, copyPath } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);

      const refusal = await history.checkOutWorkingCopy(repository, COPY_BRANCH, copyPath('again'));

      expect(refusal).toEqual(expect.any(String));
      await expect(history.workingCopies(repository)).resolves.toEqual([
        { path: repository, branch: FIRST_BRANCH },
        { path: copy, branch: COPY_BRANCH },
      ]);
    });

    it('a branch without a working copy is checked out into a new one', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));
      await history.removeWorkingCopy(repository, copyPath(COPY_BRANCH));
      const again = copyPath('again');

      const refusal = await history.checkOutWorkingCopy(repository, COPY_BRANCH, again);

      expect(refusal).toBeUndefined();
      await expect(history.workingCopies(repository)).resolves.toEqual([
        { path: repository, branch: FIRST_BRANCH },
        { path: again, branch: COPY_BRANCH },
      ]);
    });

    it('a branch whose commits the current branch holds is deleted', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));
      await history.removeWorkingCopy(repository, copyPath(COPY_BRANCH));

      const refusal = await history.deleteBranch(repository, COPY_BRANCH);

      expect(refusal).toBeUndefined();
      await expect(history.branchExists(repository, COPY_BRANCH)).resolves.toBe(false);
    });

    it('a branch that a working copy holds is not deleted', async () => {
      const { history, repository, copyPath } = await setUp();
      await history.addWorkingCopy(repository, COPY_BRANCH, copyPath(COPY_BRANCH));

      const refusal = await history.deleteBranch(repository, COPY_BRANCH);

      expect(refusal).toEqual(expect.any(String));
      await expect(history.branchExists(repository, COPY_BRANCH)).resolves.toBe(true);
    });

    it('a branch with a commit outside the current branch is not deleted', async () => {
      const { history, repository, copyPath, change } = await setUp();
      const copy = copyPath(COPY_BRANCH);
      await history.addWorkingCopy(repository, COPY_BRANCH, copy);
      await change(CHANGED_FILE, CHANGED_TEXT, copy);
      await history.commitPaths(copy, [CHANGED_FILE], 'docs: add alpha');
      await history.removeWorkingCopy(repository, copy);

      const refusal = await history.deleteBranch(repository, COPY_BRANCH);

      expect(refusal).toEqual(expect.any(String));
      await expect(history.branchExists(repository, COPY_BRANCH)).resolves.toBe(true);
    });
  });
}
