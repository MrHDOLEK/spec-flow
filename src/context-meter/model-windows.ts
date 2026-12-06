import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CONTEXT_WINDOWS_FILE = 'context-windows.json';

const OWNER_ONLY_FOLDER = 0o700;
const OWNER_ONLY_FILE = 0o600;

export interface ModelWindows {
  window(model: string): number | undefined;
  record(model: string, tokens: number): void;
}

export function contextWindowsPath(stateFolder: string): string {
  return join(stateFolder, CONTEXT_WINDOWS_FILE);
}

function windowTokens(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export class FileModelWindows implements ModelWindows {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  window(model: string): number | undefined {
    return this.#read()[model];
  }

  record(model: string, tokens: number): void {
    if (!windowTokens(tokens)) return;
    const windows = this.#read();
    if (windows[model] === tokens) return;
    windows[model] = tokens;
    mkdirSync(dirname(this.#path), { recursive: true, mode: OWNER_ONLY_FOLDER });
    const written = `${this.#path}.${process.pid}.tmp`;
    writeFileSync(written, `${JSON.stringify(windows, null, 2)}\n`, { mode: OWNER_ONLY_FILE });
    renameSync(written, this.#path);
  }

  #read(): Record<string, number> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.#path, 'utf8'));
    } catch {
      return {};
    }
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => windowTokens(entry[1])));
  }
}

export function accountWindows(windows: ModelWindows, account: string): ModelWindows {
  const key = (model: string) => `${account}/${model}`;
  return {
    window: (model) => windows.window(key(model)),
    record: (model, tokens) => windows.record(key(model), tokens),
  };
}
