import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { guardedGit } from '../../adapters/version-history/index.ts';

export type PlannedSlice = { name: string; title: string };

export type SliceBack = { slice: string; what: string };

export type KeptSlice = { slice: string; path: string; why: string };

export type SliceCleanup = { removed: string[]; kept: KeptSlice[] };

export function keptSliceLines(cleanup: SliceCleanup): string[] {
  return cleanup.kept.map((kept) => `slice worktree kept: ${kept.slice}: ${kept.path}: ${kept.why}`);
}

export interface SliceWorktrees {
  ensure(slice: string): Promise<string>;
  removeJoined(slices: string[]): SliceCleanup;
}

const SLICE_HEADING = /^\*\*(S\d+)\b([^*]*)\*\*/;
const SLICE_BACK = /^slice back: (S\d+): (.+)$/;

export const MAX_SLICES_AT_ONCE = 5;

export function planSlices(specText: string): PlannedSlice[] {
  const lines = specText.split('\n');
  const start = lines.indexOf('## Plan');
  if (start < 0) return [];
  const slices: PlannedSlice[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    const match = SLICE_HEADING.exec(line);
    if (match?.[1]) slices.push({ name: match[1], title: (match[2] ?? '').replace(/^,\s*/, '').trim() });
  }
  return slices;
}

export function slicesBack(text: string): SliceBack[] {
  return text
    .split('\n')
    .map((line) => SLICE_BACK.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ slice: match[1] ?? '', what: match[2] ?? '' }));
}

export function sliceWorktreePath(repository: string, branch: string, slice: string): string {
  return join(dirname(repository), `${basename(repository)}-${branch}-${slice.toLowerCase()}`);
}

type GitAnswer = { ok: boolean; out: string };

export class GitSliceWorktrees implements SliceWorktrees {
  readonly #repository: string;
  readonly #branch: string;

  constructor(repository: string, branch: string) {
    this.#repository = repository;
    this.#branch = branch;
  }

  #sliceBranch(slice: string): string {
    return `${this.#branch}-${slice.toLowerCase()}`;
  }

  #git(dir: string, args: string[]): GitAnswer {
    const answer = guardedGit(dir, args);
    return { ok: answer.code === 0, out: answer.stdout.trim() };
  }

  async ensure(slice: string): Promise<string> {
    const path = sliceWorktreePath(this.#repository, this.#branch, slice);
    if (existsSync(path)) return path;
    const sliceBranch = this.#sliceBranch(slice);
    const branchExists = this.#git(this.#repository, ['rev-parse', '--verify', '--quiet', `refs/heads/${sliceBranch}`]).ok;
    const added = guardedGit(this.#repository, branchExists ? ['worktree', 'add', path, sliceBranch] : ['worktree', 'add', '-b', sliceBranch, path, this.#branch]);
    if (added.code !== 0) throw new Error(`git worktree add ${path} failed: ${added.stderr.trim()}`);
    return path;
  }

  removeJoined(slices: string[]): SliceCleanup {
    const cleanup: SliceCleanup = { removed: [], kept: [] };
    for (const slice of slices) {
      const path = sliceWorktreePath(this.#repository, this.#branch, slice);
      const outcome = this.#removeOne(slice, path);
      if (outcome === 'removed') cleanup.removed.push(slice);
      else if (outcome !== 'absent') cleanup.kept.push({ slice, path, why: outcome });
    }
    return cleanup;
  }

  #removeOne(slice: string, path: string): string {
    const sliceBranch = this.#sliceBranch(slice);
    const worktreeExists = existsSync(path);
    const branchExists = this.#git(this.#repository, ['rev-parse', '--verify', '--quiet', `refs/heads/${sliceBranch}`]).ok;
    if (!worktreeExists && !branchExists) return 'absent';
    if (worktreeExists) {
      const status = this.#git(path, ['status', '--porcelain']);
      if (!status.ok) return 'git status failed';
      if (status.out !== '') return 'uncommitted files';
    }
    if (branchExists) {
      if (!this.#git(this.#repository, ['merge-base', '--is-ancestor', sliceBranch, this.#branch]).ok) return `commits not in ${this.#branch}`;
      if (!this.#git(this.#repository, ['merge-base', '--is-ancestor', sliceBranch, 'HEAD']).ok) {
        const head = this.#git(this.#repository, ['branch', '--show-current']).out || 'a detached HEAD';
        return `${sliceBranch} is not merged into ${head}, the branch ${this.#repository} has checked out`;
      }
    }
    if (worktreeExists && !this.#git(this.#repository, ['worktree', 'remove', path]).ok) return 'git worktree remove refused';
    if (branchExists && !this.#git(this.#repository, ['branch', '-d', sliceBranch]).ok) return `worktree removed, branch kept: git branch -d ${sliceBranch} refused`;
    return 'removed';
  }
}
