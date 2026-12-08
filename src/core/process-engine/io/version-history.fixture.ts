import type { HistoryPlace, HistoryRefusal, VersionHistory, WorkingCopy } from './version-history.port.ts';

export class MemoryVersionHistory implements VersionHistory {
  readonly #repository: string;
  readonly #copies: WorkingCopy[];
  readonly #changed = new Set<string>();
  readonly commits: { readonly paths: readonly string[]; readonly message: string }[] = [];

  constructor(repository: string, branch = 'main') {
    this.#repository = repository;
    this.#copies = [{ path: repository, branch }];
  }

  change(path: string): void {
    this.#changed.add(path);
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

  async hasChanges(_folder: string, paths: readonly string[] = []): Promise<boolean> {
    return paths.length === 0 ? this.#changed.size > 0 : paths.some((path) => this.#changed.has(path));
  }

  async commitPaths(_folder: string, paths: readonly string[], message: string): Promise<HistoryRefusal> {
    const changed = paths.filter((path) => this.#changed.has(path));
    if (changed.length === 0) return undefined;
    for (const path of changed) this.#changed.delete(path);
    this.commits.push({ paths: changed, message });
    return undefined;
  }

  async addWorkingCopy(_folder: string, branch: string, path: string): Promise<HistoryRefusal> {
    if (this.#copies.some((copy) => copy.branch === branch)) return `fatal: a branch named '${branch}' already exists`;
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
