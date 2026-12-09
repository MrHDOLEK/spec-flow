import { randomUUID } from 'node:crypto';
import { type BigIntStats, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Clock } from '#lib/clock';

const PID_FILE = 'pid';
const TOKEN_FILE = 'owner';
const HOLDER_SUFFIX = '.holder';

export const HALF_MADE_GRACE_MS = 5_000;

type HolderFile = 'inside' | 'beside';

export type StrayOwnPid = 'dead' | 'live';

export type LockPolicy = {
  readonly holderFile: HolderFile;
  readonly halfMadeMs?: number;
  readonly liveHolderMs: number;
  readonly strayOwnPid: StrayOwnPid;
  readonly tries: number;
  readonly waitMs: number;
  readonly busy: (name: string) => Error;
};

export interface Locks {
  tryTake(name: string, policy: LockPolicy, token: string): boolean;
  release(name: string, token: string): void;
  hold<T>(name: string, policy: LockPolicy, token: string, work: () => Promise<T>): Promise<T>;
}

type FolderLocksParts = { readonly clock: Clock; readonly alive: (pid: number) => boolean; readonly ownPid: number };

type Holder = { readonly pid: number | undefined; readonly token: string };

type FolderIdentity = { readonly inode: bigint; readonly modifiedAt: bigint };

type JudgedLock = { readonly identity: FolderIdentity; readonly holder: Holder };

type FoundLock = JudgedLock & { readonly madeAt: number };

type HolderFileLines = { readonly pid: string; readonly inode: string; readonly token: string; readonly modifiedAt: string };

const UNKNOWN_HOLDER: Holder = { pid: undefined, token: '' };

function knownPid(text: string): number | undefined {
  const pid = Number(text.trim());
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

function textOf(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

export function lockHolder(lock: string): number {
  return knownPid(textOf(join(lock, PID_FILE)) ?? '') ?? Number.NaN;
}

export function lockTaken(lock: string, token: string, pid: number = process.pid): boolean {
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  writeFileSync(join(lock, PID_FILE), String(pid));
  writeFileSync(join(lock, TOKEN_FILE), token);
  return true;
}

function holderPath(lock: string): string {
  return `${lock}${HOLDER_SUFFIX}`;
}

function insideHolder(lock: string): Holder {
  return { pid: knownPid(textOf(join(lock, PID_FILE)) ?? ''), token: textOf(join(lock, TOKEN_FILE)) ?? '' };
}

function holderFileText(pid: number, identity: FolderIdentity, token: string): string {
  return `${pid}\n${identity.inode}\n${token}\n${identity.modifiedAt}\n`;
}

function holderFileLines(lock: string): HolderFileLines {
  const [pid = '', inode = '', token = '', modifiedAt = ''] = (textOf(holderPath(lock)) ?? '').split('\n');
  return { pid, inode, token, modifiedAt };
}

function namesFolder(lines: HolderFileLines, identity: FolderIdentity): boolean {
  return lines.inode === String(identity.inode) && lines.modifiedAt === String(identity.modifiedAt);
}

function besideHolder(lock: string, identity: FolderIdentity): Holder {
  const lines = holderFileLines(lock);
  return namesFolder(lines, identity) ? { pid: knownPid(lines.pid), token: lines.token } : UNKNOWN_HOLDER;
}

function holderOf(lock: string, folder: string, holderFile: HolderFile, identity: FolderIdentity): Holder {
  return holderFile === 'inside' ? insideHolder(folder) : besideHolder(lock, identity);
}

function identityIn(stats: BigIntStats): FolderIdentity {
  return { inode: stats.ino, modifiedAt: stats.mtimeNs };
}

function identityOf(path: string): FolderIdentity | undefined {
  try {
    return identityIn(statSync(path, { bigint: true }));
  } catch {
    return undefined;
  }
}

function sameFolder(found: FolderIdentity | undefined, seen: FolderIdentity): boolean {
  return found !== undefined && found.inode === seen.inode && found.modifiedAt === seen.modifiedAt;
}

function sameHolder(found: Holder, judged: Holder): boolean {
  return found.pid === judged.pid && found.token === judged.token;
}

function forgetBesideHolder(lock: string, identity: FolderIdentity): void {
  if (namesFolder(holderFileLines(lock), identity)) rmSync(holderPath(lock), { force: true });
}

function isEmptyFolder(path: string): boolean {
  try {
    return readdirSync(path).length === 0;
  } catch {
    return false;
  }
}

function putBack(moved: string, name: string): void {
  try {
    renameSync(moved, name);
  } catch {}
}

export class FolderLocks implements Locks {
  readonly #clock: Clock;
  readonly #alive: (pid: number) => boolean;
  readonly #ownPid: number;
  readonly #held = new Map<string, string>();

  constructor(parts: FolderLocksParts) {
    this.#clock = parts.clock;
    this.#alive = parts.alive;
    this.#ownPid = parts.ownPid;
  }

  tryTake(name: string, policy: LockPolicy, token: string): boolean {
    mkdirSync(dirname(name), { recursive: true });
    if (this.#made(name, policy.holderFile, token)) return true;
    const found = this.#found(name, policy.holderFile);
    if (found === undefined) return this.#made(name, policy.holderFile, token);
    return this.#due(name, found, policy) && this.#takenOver(name, found, policy.holderFile) && this.#made(name, policy.holderFile, token);
  }

  release(name: string, token: string): void {
    if (this.#held.get(name) === token) this.#held.delete(name);
    if (this.#owns(insideHolder(name), token)) {
      rmSync(name, { recursive: true, force: true });
      return;
    }
    const identity = identityOf(name);
    if (identity === undefined) return;
    const holder = besideHolder(name, identity);
    if (!this.#owns(holder, token) || !isEmptyFolder(name)) return;
    const moved = this.#setAside(name, { identity, holder }, 'beside', 'released');
    if (moved === undefined) return;
    forgetBesideHolder(name, identity);
    rmSync(moved, { recursive: true, force: true });
  }

  async hold<T>(name: string, policy: LockPolicy, token: string, work: () => Promise<T>): Promise<T> {
    for (let attempt = 1; !this.tryTake(name, policy, token); attempt += 1) {
      if (attempt >= policy.tries) throw policy.busy(name);
      await this.#clock.after(policy.waitMs);
    }
    try {
      return await work();
    } finally {
      this.release(name, token);
    }
  }

  #owns(holder: Holder, token: string): boolean {
    return holder.pid === this.#ownPid && holder.token === token;
  }

  #made(name: string, holderFile: HolderFile, token: string): boolean {
    if (holderFile === 'inside') {
      if (!lockTaken(name, token, this.#ownPid)) return false;
    } else if (!this.#madeWithHolderBeside(name, token)) return false;
    this.#held.set(name, token);
    return true;
  }

  #madeWithHolderBeside(name: string, token: string): boolean {
    try {
      mkdirSync(name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
    const identity = identityOf(name);
    if (identity === undefined) return false;
    const written = `${holderPath(name)}.${this.#ownPid}.${randomUUID()}`;
    writeFileSync(written, holderFileText(this.#ownPid, identity, token));
    renameSync(written, holderPath(name));
    return true;
  }

  #found(name: string, holderFile: HolderFile): FoundLock | undefined {
    let stats: BigIntStats;
    try {
      stats = statSync(name, { bigint: true });
    } catch {
      return undefined;
    }
    const identity = identityIn(stats);
    return { identity, madeAt: Number(stats.mtimeMs), holder: holderOf(name, name, holderFile, identity) };
  }

  #due(name: string, found: FoundLock, policy: LockPolicy): boolean {
    const age = this.#clock.now() - found.madeAt;
    const { pid, token } = found.holder;
    if (pid === undefined) return age > (policy.halfMadeMs ?? HALF_MADE_GRACE_MS);
    const live = pid === this.#ownPid ? this.#held.get(name) === token || policy.strayOwnPid === 'live' : this.#alive(pid);
    return !live || age > policy.liveHolderMs;
  }

  #takenOver(name: string, judged: JudgedLock, holderFile: HolderFile): boolean {
    const moved = this.#setAside(name, judged, holderFile, 'stale');
    if (moved === undefined) return false;
    if (holderFile === 'beside') forgetBesideHolder(name, judged.identity);
    rmSync(moved, { recursive: true, force: true });
    return true;
  }

  #setAside(name: string, judged: JudgedLock, holderFile: HolderFile, ending: string): string | undefined {
    const moved = `${name}.${this.#ownPid}.${randomUUID()}.${ending}`;
    try {
      renameSync(name, moved);
    } catch {
      return undefined;
    }
    if (sameFolder(identityOf(moved), judged.identity) && sameHolder(holderOf(name, moved, holderFile, judged.identity), judged.holder)) return moved;
    putBack(moved, name);
    return undefined;
  }
}
