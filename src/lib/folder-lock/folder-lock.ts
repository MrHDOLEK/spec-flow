import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type Clock, SystemClock } from '../clock/index.ts';

const PID_FILE = 'pid';
const TOKEN_FILE = 'owner';
const HOLDER_SUFFIX = '.holder';

type HolderFile = 'inside' | 'beside';

export type StrayOwnPid = 'dead' | 'live';

export type LockPolicy = {
  readonly holderFile: HolderFile;
  readonly halfMadeMs: number;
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

type FoundLock = { readonly identity: bigint; readonly madeAt: number; readonly holder: Holder };

const UNKNOWN_HOLDER: Holder = { pid: undefined, token: '' };

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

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

function besideHolder(lock: string, identity: bigint): Holder {
  const [pid = '', inode = '', token = ''] = (textOf(holderPath(lock)) ?? '').split('\n');
  return inode === String(identity) ? { pid: knownPid(pid), token } : UNKNOWN_HOLDER;
}

function identityOf(path: string): bigint | undefined {
  try {
    return statSync(path, { bigint: true }).ino;
  } catch {
    return undefined;
  }
}

function forgetBesideHolder(lock: string, identity: bigint): void {
  const [, inode] = (textOf(holderPath(lock)) ?? '').split('\n');
  if (inode === String(identity)) rmSync(holderPath(lock), { force: true });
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
    return this.#due(name, found, policy) && this.#takenOver(name, found.identity, policy.holderFile) && this.#made(name, policy.holderFile, token);
  }

  release(name: string, token: string): void {
    if (this.#held.get(name) === token) this.#held.delete(name);
    if (this.#owns(insideHolder(name), token)) {
      rmSync(name, { recursive: true, force: true });
      return;
    }
    const identity = identityOf(name);
    if (identity === undefined || !this.#owns(besideHolder(name, identity), token) || !isEmptyFolder(name)) return;
    const moved = this.#setAside(name, identity, 'released');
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
    const written = `${holderPath(name)}.${this.#ownPid}.${randomUUID()}`;
    writeFileSync(written, `${this.#ownPid}\n${identityOf(name)}\n${token}\n`);
    renameSync(written, holderPath(name));
    return true;
  }

  #found(name: string, holderFile: HolderFile): FoundLock | undefined {
    let identity: bigint;
    let madeAt: number;
    try {
      const stats = statSync(name, { bigint: true });
      identity = stats.ino;
      madeAt = Number(stats.mtimeMs);
    } catch {
      return undefined;
    }
    return { identity, madeAt, holder: holderFile === 'inside' ? insideHolder(name) : besideHolder(name, identity) };
  }

  #due(name: string, found: FoundLock, policy: LockPolicy): boolean {
    const age = this.#clock.now() - found.madeAt;
    const { pid, token } = found.holder;
    if (pid === undefined) return age > policy.halfMadeMs;
    const live = pid === this.#ownPid ? this.#held.get(name) === token || policy.strayOwnPid === 'live' : this.#alive(pid);
    return !live || age > policy.liveHolderMs;
  }

  #takenOver(name: string, seen: bigint, holderFile: HolderFile): boolean {
    const moved = this.#setAside(name, seen, 'stale');
    if (moved === undefined) return false;
    if (holderFile === 'beside') forgetBesideHolder(name, seen);
    rmSync(moved, { recursive: true, force: true });
    return true;
  }

  #setAside(name: string, seen: bigint, ending: string): string | undefined {
    const moved = `${name}.${this.#ownPid}.${randomUUID()}.${ending}`;
    try {
      renameSync(name, moved);
    } catch {
      return undefined;
    }
    if (identityOf(moved) === seen) return moved;
    putBack(moved, name);
    return undefined;
  }
}

export const systemLocks: Locks = new FolderLocks({ clock: new SystemClock(), alive: pidAlive, ownPid: process.pid });
