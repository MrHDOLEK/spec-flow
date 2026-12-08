import type { TextFiles } from './index.ts';

export class MemoryTextFiles implements TextFiles {
  readonly #texts = new Map<string, string>();

  read(path: string): string | undefined {
    return this.#texts.get(path);
  }

  write(path: string, text: string): void {
    this.#texts.set(path, text);
  }
}
