import { basename, dirname, join } from 'node:path';
import type { SliceCleanup } from '../reducers/index.ts';
import { SLICE_KEPT, sliceBranchOf, sliceWorktreeName, sliceWorktreeRefused } from '../values/index.ts';
import type { SpecFlowPorts } from './spec-flow-ports.ts';

export interface SliceWorktrees {
  ensure(slice: string): Promise<string>;
  removeJoined(slices: string[]): Promise<SliceCleanup>;
}

export type SliceWorktreePorts = Pick<SpecFlowPorts, 'history' | 'files'>;

type Removal = { readonly kind: 'absent' } | { readonly kind: 'removed' } | { readonly kind: 'kept'; readonly why: string };

const ABSENT: Removal = { kind: 'absent' };
const REMOVED: Removal = { kind: 'removed' };
const CHECKED_OUT = 'HEAD';

function kept(why: string): Removal {
  return { kind: 'kept', why };
}

export function sliceWorktreePath(repository: string, branch: string, slice: string): string {
  return join(dirname(repository), sliceWorktreeName(basename(repository), branch, slice));
}

export class HistorySliceWorktrees implements SliceWorktrees {
  readonly #ports: SliceWorktreePorts;
  readonly #repository: string;
  readonly #branch: string;

  constructor(ports: SliceWorktreePorts, repository: string, branch: string) {
    this.#ports = ports;
    this.#repository = repository;
    this.#branch = branch;
  }

  async ensure(slice: string): Promise<string> {
    const path = sliceWorktreePath(this.#repository, this.#branch, slice);
    if (this.#ports.files.has(path)) return path;
    const sliceBranch = sliceBranchOf(this.#branch, slice);
    const { history } = this.#ports;
    const refusal = (await history.branchExists(this.#repository, sliceBranch))
      ? await history.checkOutWorkingCopy(this.#repository, sliceBranch, path)
      : await history.addWorkingCopy(this.#repository, sliceBranch, path, this.#branch);
    if (refusal !== undefined) throw new Error(sliceWorktreeRefused(path, refusal));
    return path;
  }

  async removeJoined(slices: string[]): Promise<SliceCleanup> {
    const cleanup: SliceCleanup = { removed: [], kept: [] };
    for (const slice of slices) {
      const path = sliceWorktreePath(this.#repository, this.#branch, slice);
      const removal = await this.#removeOne(slice, path);
      if (removal.kind === 'removed') cleanup.removed.push(slice);
      if (removal.kind === 'kept') cleanup.kept.push({ slice, path, why: removal.why });
    }
    return cleanup;
  }

  async #removeOne(slice: string, path: string): Promise<Removal> {
    const { history, files } = this.#ports;
    const sliceBranch = sliceBranchOf(this.#branch, slice);
    const worktreeExists = files.has(path);
    const branchExists = await history.branchExists(this.#repository, sliceBranch);
    if (!worktreeExists && !branchExists) return ABSENT;
    if (worktreeExists && (await history.hasChanges(path))) return kept(SLICE_KEPT.uncommitted);
    if (branchExists) {
      if (!(await history.isAncestor(this.#repository, sliceBranch, this.#branch))) return kept(SLICE_KEPT.notJoined(this.#branch));
      const head = (await history.placeOf(this.#repository))?.branch;
      if (!(await history.isAncestor(this.#repository, sliceBranch, head ?? CHECKED_OUT))) return kept(SLICE_KEPT.notMerged(sliceBranch, head, this.#repository));
    }
    if (worktreeExists && (await history.removeWorkingCopy(this.#repository, path)) !== undefined) return kept(SLICE_KEPT.removeRefused);
    if (branchExists && (await history.deleteBranch(this.#repository, sliceBranch)) !== undefined) return kept(SLICE_KEPT.branchKept(sliceBranch));
    return REMOVED;
  }
}
