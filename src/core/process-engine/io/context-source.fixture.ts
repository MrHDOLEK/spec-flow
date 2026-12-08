import type { ContextHit, ContextSource } from './index.ts';

const EXCERPT_LENGTH = 120;

export class MemoryContextSource implements ContextSource {
  readonly #pages: Readonly<Record<string, string>>;
  readonly #topics: readonly string[];

  constructor(pages: Readonly<Record<string, string>>, topics: readonly string[] = []) {
    this.#pages = pages;
    this.#topics = topics;
  }

  async search(words: string): Promise<readonly ContextHit[]> {
    const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
    return Object.entries(this.#pages)
      .filter(([, text]) => wanted.length > 0 && wanted.every((word) => text.toLowerCase().includes(word)))
      .map(([name, text]) => ({ name, excerpt: text.slice(0, EXCERPT_LENGTH) }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async names(words: string): Promise<readonly string[]> {
    return (await this.search(words)).map((hit) => hit.name);
  }

  async read(name: string): Promise<string | undefined> {
    return this.#pages[name];
  }

  async topics(): Promise<readonly string[]> {
    return [...this.#topics].sort((left, right) => left.localeCompare(right));
  }
}
