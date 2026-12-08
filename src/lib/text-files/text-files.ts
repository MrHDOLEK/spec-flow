import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export interface TextFiles {
  read(path: string): string | undefined;
  write(path: string, text: string): void;
}

export class NodeTextFiles implements TextFiles {
  read(path: string): string | undefined {
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  }

  write(path: string, text: string): void {
    writeFileSync(path, text);
  }
}
