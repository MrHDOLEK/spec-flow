import type { HistoryPlace, HistoryRefusal, VersionHistory, WorkingCopy } from './version-history.port.ts';

const TRAILING_NEWLINES = /\n+$/;
const CHECKED_OUT = 'HEAD';

export class MemoryVersionHistory implements VersionHistory {
  readonly #repository: string;
  readonly #copies: WorkingCopy[];
  readonly #changed = new Map<string, string>();
  readonly #branchFiles = new Map<string, Map<string, string>>();
  readonly #branchCommits = new Map<string, readonly number[]>();
  readonly commits: { readonly paths: readonly string[]; readonly message: string }[] = [];

  constructor(repository: string, branch = 'main') {
    this.#repository = repository;
    this.#copies = [{ path: repository, branch }];
    this.#branchFiles.set(branch, new Map());
    this.#branchCommits.set(branch, []);
  }

  change(path: string, text = ''): void {
    this.#changed.set(path, text);
  }

  #branchOf(folder: string): string | undefined {
    return this.#copies.find((candidate) => folder === candidate.path || folder.startsWith(`${candidate.path}/`))?.branch;
  }

  async placeOf(folder: string): Promise<HistoryPlace | undefined> {
    const copy = this.#copies.find((candidate) => folder === candidate.path || folder.startsWith(`${candidate.path}/`));
    return copy === undefined ? undefined : { top: copy.path, branch: copy.branch };
  }

  async defaultBranch(): Promise<string> {
    return 'main';
  }

  async commonFolder(folder: string): Promise<string | undefined> {
    return (await this.placeOf(folder)) === undefined ? undefined : `${this.#repository}/.git`;
  }

  async workingCopies(): Promise<readonly WorkingCopy[]> {
    return [...this.#copies];
  }

  async branches(): Promise<readonly string[]> {
    return [...this.#branchFiles.keys()].sort();
  }

  async branchExists(_folder: string, branch: string): Promise<boolean> {
    return this.#branchFiles.has(branch);
  }

  #named(folder: string, name: string): string {
    return name === CHECKED_OUT ? (this.#branchOf(folder) ?? '') : name;
  }

  async isAncestor(folder: string, ancestor: string, descendant: string): Promise<boolean> {
    const older = this.#branchCommits.get(this.#named(folder, ancestor));
    const inside = this.#branchCommits.get(this.#named(folder, descendant));
    if (older === undefined || inside === undefined) return false;
    return older.every((commit) => inside.includes(commit));
  }

  async deleteBranch(folder: string, branch: string): Promise<HistoryRefusal> {
    if (!this.#branchFiles.has(branch)) return `error: branch '${branch}' not found`;
    if (this.#copies.some((copy) => copy.branch === branch)) return `error: cannot delete branch '${branch}' used by worktree`;
    if (!(await this.isAncestor(folder, branch, this.#branchOf(folder) ?? ''))) return `error: the branch '${branch}' is not fully merged`;
    this.#branchFiles.delete(branch);
    this.#branchCommits.delete(branch);
    return undefined;
  }

  async filesAt(_folder: string, branch: string, path: string): Promise<readonly string[]> {
    const inside = [...(this.#branchFiles.get(branch)?.keys() ?? [])].filter((file) => file.startsWith(`${path}/`));
    const heads = inside.map((file) => file.slice(path.length + 1).split('/')[0] ?? '');
    return [...new Set(heads.map((head) => [path, head].join('/')))].sort();
  }

  async fileAt(_folder: string, branch: string, path: string): Promise<string | undefined> {
    return this.#branchFiles.get(branch)?.get(path)?.replace(TRAILING_NEWLINES, '');
  }

  async hasChanges(_folder: string, paths: readonly string[] = []): Promise<boolean> {
    return paths.length === 0 ? this.#changed.size > 0 : paths.some((path) => this.#changed.has(path));
  }

  async commitPaths(folder: string, paths: readonly string[], message: string): Promise<HistoryRefusal> {
    const changed = paths.filter((path) => this.#changed.has(path));
    if (changed.length === 0) return undefined;
    const branch = this.#branchOf(folder) ?? '';
    const files = this.#branchFiles.get(branch);
    for (const path of changed) {
      files?.set(path, this.#changed.get(path) ?? '');
      this.#changed.delete(path);
    }
    this.commits.push({ paths: changed, message });
    this.#branchCommits.set(branch, [...(this.#branchCommits.get(branch) ?? []), this.commits.length]);
    return undefined;
  }

  async addWorkingCopy(folder: string, branch: string, path: string, from?: string): Promise<HistoryRefusal> {
    if (this.#branchFiles.has(branch)) return `fatal: a branch named '${branch}' already exists`;
    const start = from === undefined ? (this.#branchOf(folder) ?? '') : this.#named(folder, from);
    this.#copies.push({ path, branch });
    this.#branchFiles.set(branch, new Map(this.#branchFiles.get(start)));
    this.#branchCommits.set(branch, [...(this.#branchCommits.get(start) ?? [])]);
    return undefined;
  }

  async checkOutWorkingCopy(_folder: string, branch: string, path: string): Promise<HistoryRefusal> {
    if (!this.#branchFiles.has(branch)) return `fatal: invalid reference: ${branch}`;
    if (this.#copies.some((copy) => copy.branch === branch)) return `fatal: '${branch}' is already used by worktree`;
    this.#copies.push({ path, branch });
    return undefined;
  }

  async removeWorkingCopy(_folder: string, path: string): Promise<HistoryRefusal> {
    const at = this.#copies.findIndex((copy, index) => index > 0 && copy.path === path);
    if (at < 0) return `fatal: '${path}' is not a working tree`;
    this.#copies.splice(at, 1);
    return undefined;
  }
}
