import type { HistoryPlace, HistoryRefusal, VersionHistory, WorkingCopy } from './version-history.port.ts';

const TRAILING_NEWLINES = /\n+$/;

export class MemoryVersionHistory implements VersionHistory {
  readonly #repository: string;
  readonly #copies: WorkingCopy[];
  readonly #changed = new Map<string, string>();
  readonly #branchFiles = new Map<string, Map<string, string>>();
  readonly commits: { readonly paths: readonly string[]; readonly message: string }[] = [];

  constructor(repository: string, branch = 'main') {
    this.#repository = repository;
    this.#copies = [{ path: repository, branch }];
    this.#branchFiles.set(branch, new Map());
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
    const files = this.#branchFiles.get(this.#branchOf(folder) ?? '');
    for (const path of changed) {
      files?.set(path, this.#changed.get(path) ?? '');
      this.#changed.delete(path);
    }
    this.commits.push({ paths: changed, message });
    return undefined;
  }

  async addWorkingCopy(folder: string, branch: string, path: string): Promise<HistoryRefusal> {
    if (this.#copies.some((copy) => copy.branch === branch)) return `fatal: a branch named '${branch}' already exists`;
    this.#copies.push({ path, branch });
    this.#branchFiles.set(branch, new Map(this.#branchFiles.get(this.#branchOf(folder) ?? '')));
    return undefined;
  }

  async removeWorkingCopy(_folder: string, path: string): Promise<HistoryRefusal> {
    const at = this.#copies.findIndex((copy, index) => index > 0 && copy.path === path);
    if (at < 0) return `fatal: '${path}' is not a working tree`;
    this.#copies.splice(at, 1);
    return undefined;
  }
}
