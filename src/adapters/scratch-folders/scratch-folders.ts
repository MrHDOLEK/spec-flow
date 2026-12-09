import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PRIVATE_FOLDER = 0o700;
const GROUP_OR_OTHERS = 0o077;

export function privateTmpRoot(root: string): string {
  mkdirSync(root, { recursive: true, mode: PRIVATE_FOLDER });
  const stats = lstatSync(root);
  if (!stats.isDirectory() || stats.uid !== process.getuid?.()) throw new Error(`${root} is not a folder of this user, so the run makes no {tmp} in it`);
  if ((stats.mode & GROUP_OR_OTHERS) !== 0) chmodSync(root, PRIVATE_FOLDER);
  return root;
}

export function systemTmpRoot(): string {
  return join(realpathSync(tmpdir()), 'spec-run');
}

export class RunTmpFolders {
  readonly #root: string;
  readonly #made = new Map<string, Map<string, string>>();

  constructor(root: string) {
    this.#root = root;
  }

  folder(specId: string, owner: string): string {
    const ofSpec = this.#made.get(specId) ?? new Map<string, string>();
    this.#made.set(specId, ofSpec);
    const known = ofSpec.get(owner);
    if (known) return known;
    const made = mkdtempSync(join(privateTmpRoot(this.#root), `${specId}-${owner}-`));
    ofSpec.set(owner, made);
    return made;
  }

  remove(specId: string): void {
    for (const folder of this.#made.get(specId)?.values() ?? []) rmSync(folder, { recursive: true, force: true });
    this.#made.delete(specId);
  }
}
