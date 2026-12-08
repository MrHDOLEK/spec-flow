import { MemoryTextFiles } from '../../../lib/text-files/text-files.fixture.ts';
import { linesOf, SPEC_CARD } from '../values/index.ts';
import type { RepositoryFiles } from './spec-flow-ports.ts';

const MARKDOWN_END = '.md';

function under(folder: string, path: string): boolean {
  return path.startsWith(`${folder}/`);
}

export class MemoryRepositoryFiles implements RepositoryFiles {
  readonly #texts = new MemoryTextFiles();
  readonly #files = new Set<string>();
  readonly #folders = new Set<string>();

  read(path: string): string | undefined {
    return this.#texts.read(path);
  }

  write(path: string, text: string): void {
    this.#texts.write(path, text);
    this.#files.add(path);
  }

  has(path: string): boolean {
    return this.#files.has(path) || this.#folders.has(path) || [...this.#files].some((file) => under(path, file));
  }

  makeFolder(path: string): void {
    this.#folders.add(path);
  }

  specCards(specRoot: string): readonly string[] {
    return [...this.#files]
      .filter((path) => under(specRoot, path) && path.endsWith(MARKDOWN_END) && linesOf(this.read(path) ?? '').includes(SPEC_CARD))
      .sort();
  }
}
