import type { HistoryPlace, HistoryRefusal, VersionHistory, WorkingCopy } from '#engine/io';
import type { GitCommands } from '#lib/git-commands';
import { holderRefusal, worktreeBusy } from './worktree-place.ts';

const TRAILING_NEWLINES = /\n+$/;
const COPY_LINE = 'worktree ';
const BRANCH_LINE = 'branch refs/heads/';
const FIRST_BRANCH = 'main';

export class GitVersionHistory implements VersionHistory {
  readonly #git: GitCommands;

  constructor(git: GitCommands) {
    this.#git = git;
  }

  async #output(folder: string, args: readonly string[]): Promise<string | undefined> {
    const reply = await this.#git.run(args, { cwd: folder });
    return reply.code === 0 ? reply.stdout.replace(TRAILING_NEWLINES, '') : undefined;
  }

  async #refusal(folder: string, args: readonly string[]): Promise<HistoryRefusal> {
    const reply = await this.#git.run(args, { cwd: folder });
    if (reply.code === 0) return undefined;
    return reply.stderr.replace(TRAILING_NEWLINES, '') || reply.stdout.replace(TRAILING_NEWLINES, '') || `git ${args[0] ?? ''} failed`;
  }

  async placeOf(folder: string): Promise<HistoryPlace | undefined> {
    const top = await this.#output(folder, ['rev-parse', '--show-toplevel']);
    if (!top) return undefined;
    const branch = await this.#output(top, ['branch', '--show-current']);
    return { top, branch: branch || undefined };
  }

  async defaultBranch(folder: string): Promise<string> {
    const head = await this.#output(folder, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    return head ? head.replace(/^origin\//, '') : FIRST_BRANCH;
  }

  async commonFolder(folder: string): Promise<string | undefined> {
    return (await this.#output(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'])) || undefined;
  }

  async workingCopies(folder: string): Promise<readonly WorkingCopy[]> {
    const listed = (await this.#output(folder, ['worktree', 'list', '--porcelain'])) ?? '';
    const copies: { path: string; branch: string | undefined }[] = [];
    for (const line of listed.split('\n')) {
      if (line.startsWith(COPY_LINE)) copies.push({ path: line.slice(COPY_LINE.length), branch: undefined });
      const last = copies.at(-1);
      if (line.startsWith(BRANCH_LINE) && last) last.branch = line.slice(BRANCH_LINE.length);
    }
    return copies;
  }

  async branches(folder: string): Promise<readonly string[]> {
    const listed = (await this.#output(folder, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])) ?? '';
    return listed.split('\n').filter(Boolean);
  }

  async branchExists(folder: string, branch: string): Promise<boolean> {
    return (await this.#git.run(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: folder })).code === 0;
  }

  async isAncestor(folder: string, ancestor: string, descendant: string): Promise<boolean> {
    return (await this.#git.run(['merge-base', '--is-ancestor', ancestor, descendant], { cwd: folder })).code === 0;
  }

  deleteBranch(folder: string, branch: string): Promise<HistoryRefusal> {
    return this.#refusal(folder, ['branch', '-d', branch]);
  }

  async filesAt(folder: string, branch: string, path: string): Promise<readonly string[]> {
    const listed = (await this.#output(folder, ['ls-tree', '--name-only', branch, `${path}/`])) ?? '';
    return listed.split('\n').filter(Boolean);
  }

  fileAt(folder: string, branch: string, path: string): Promise<string | undefined> {
    return this.#output(folder, ['show', `${branch}:${path}`]);
  }

  async hasChanges(folder: string, paths: readonly string[] = []): Promise<boolean> {
    return Boolean(await this.#output(folder, ['status', '--porcelain', '--', ...paths]));
  }

  async commitPaths(folder: string, paths: readonly string[], message: string): Promise<HistoryRefusal> {
    if (!(await this.hasChanges(folder, paths))) return undefined;
    const added = await this.#refusal(folder, ['add', '--', ...paths]);
    if (added !== undefined) return added;
    const committed = await this.#refusal(folder, ['commit', '-q', '-m', message, '--', ...paths]);
    if (committed !== undefined) await this.#git.run(['reset', '-q', '--', ...paths], { cwd: folder });
    return committed;
  }

  addWorkingCopy(folder: string, branch: string, path: string, from?: string): Promise<HistoryRefusal> {
    return this.#refusal(folder, ['worktree', 'add', '-q', '-b', branch, path, ...(from === undefined ? [] : [from])]);
  }

  checkOutWorkingCopy(folder: string, branch: string, path: string): Promise<HistoryRefusal> {
    return this.#refusal(folder, ['worktree', 'add', '-q', path, branch]);
  }

  removeWorkingCopy(folder: string, path: string): Promise<HistoryRefusal> {
    const held = holderRefusal(path, worktreeBusy(path));
    if (held !== undefined) return Promise.resolve(held);
    return this.#refusal(folder, ['worktree', 'remove', path]);
  }
}
