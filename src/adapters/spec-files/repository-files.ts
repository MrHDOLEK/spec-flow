import { existsSync, mkdirSync } from 'node:fs';
import { NodeTextFiles } from '../../lib/text-files/index.ts';
import type { RepositoryFiles } from '../../processes/spec-flow/io/index.ts';
import { specCards } from './spec-resolution.ts';

export class DiskRepositoryFiles implements RepositoryFiles {
  readonly #text = new NodeTextFiles();

  read(path: string): string | undefined {
    return this.#text.read(path);
  }

  write(path: string, text: string): void {
    this.#text.write(path, text);
  }

  has(path: string): boolean {
    return existsSync(path);
  }

  makeFolder(path: string): void {
    mkdirSync(path, { recursive: true });
  }

  specCards(specRoot: string): readonly string[] {
    return specCards(specRoot);
  }
}
