import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OWNER_FILE = 'pid';
const TOKEN_FILE = 'owner';

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function lockHolder(lock: string): number {
  try {
    return Number(readFileSync(join(lock, OWNER_FILE), 'utf8').trim());
  } catch {
    return Number.NaN;
  }
}

function ownerDead(lock: string): boolean {
  const pid = lockHolder(lock);
  return Number.isInteger(pid) && pid > 0 && !pidAlive(pid);
}

export function staleIdentity(lock: string, staleMs: number): bigint | undefined {
  try {
    const stats = statSync(lock, { bigint: true });
    return ownerDead(lock) || Date.now() - Number(stats.mtimeMs) > staleMs ? stats.ino : undefined;
  } catch {
    return undefined;
  }
}

export function takenOver(lock: string, seen: bigint): boolean {
  const claimed = `${lock}.${process.pid}.${randomUUID()}.stale`;
  try {
    renameSync(lock, claimed);
  } catch {
    return false;
  }
  let identity: bigint | undefined;
  try {
    identity = statSync(claimed, { bigint: true }).ino;
  } catch {
    identity = undefined;
  }
  if (identity === seen) {
    rmSync(claimed, { recursive: true, force: true });
    return true;
  }
  try {
    renameSync(claimed, lock);
  } catch {
    rmSync(claimed, { recursive: true, force: true });
  }
  return false;
}

export function lockTaken(lock: string, token: string): boolean {
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  writeFileSync(join(lock, OWNER_FILE), String(process.pid));
  writeFileSync(join(lock, TOKEN_FILE), token);
  return true;
}

export function lockReleased(lock: string, token: string): void {
  let owner: string;
  try {
    owner = readFileSync(join(lock, TOKEN_FILE), 'utf8');
  } catch {
    return;
  }
  if (owner === token) rmSync(lock, { recursive: true, force: true });
}
