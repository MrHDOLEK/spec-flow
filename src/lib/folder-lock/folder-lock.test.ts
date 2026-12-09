import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '#lib/clock';
import { FolderLocks, HALF_MADE_GRACE_MS, type LockPolicy } from './index.ts';
import { locksContract } from './locks.contract.ts';

const DEAD_PID = 999_999;
const OWN_PID = 101;
const UNREADABLE = 0o000;
const READABLE = 0o755;

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratch(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'folder-lock-')));
  folders.push(folder);
  return folder;
}

function policy(holderFile: LockPolicy['holderFile']): LockPolicy {
  return {
    holderFile,
    liveHolderMs: Number.POSITIVE_INFINITY,
    strayOwnPid: 'dead',
    tries: 1,
    waitMs: 0,
    busy: () => new Error('busy'),
  };
}

for (const holderFile of ['inside', 'beside'] as const) {
  locksContract(`folder locks with the holder file ${holderFile}`, () => {
    const clock = new ManualClock(Date.now());
    const living = new Set<number>();
    return {
      clock,
      living,
      name: join(scratch(), 'thing.lock'),
      policy: policy(holderFile),
      halfMade: (name) => mkdirSync(name),
      madeAt: (name) => statSync(name).mtimeMs,
      locksOf: (pid) => new FolderLocks({ clock, alive: (holder) => living.has(holder), ownPid: pid }),
    };
  });
}

describe('folder locks', () => {
  it.each(['', '0'])('pid file of 0 is half-made: a pid file of "%s" waits for the age of a half-made lock', async (pid) => {
    const name = join(scratch(), 'thing.lock');
    mkdirSync(name);
    writeFileSync(join(name, 'pid'), pid);
    const clock = new ManualClock(statSync(name).mtimeMs + HALF_MADE_GRACE_MS - 1);
    const locks = new FolderLocks({ clock, alive: () => true, ownPid: OWN_PID });

    const young = locks.tryTake(name, policy('inside'), 'a');
    await clock.advance(2);
    const old = locks.tryTake(name, policy('inside'), 'a');

    expect([young, old]).toEqual([false, true]);
  });

  it('a holder file beside the lock that names another folder leaves the lock half-made', () => {
    const name = join(scratch(), 'thing.lock');
    mkdirSync(name);
    writeFileSync(`${name}.holder`, `${DEAD_PID}\n1\nleft\n`);
    const locks = new FolderLocks({ clock: new ManualClock(Date.now()), alive: () => false, ownPid: OWN_PID });

    const taken = locks.tryTake(name, policy('beside'), 'a');

    expect(taken).toBe(false);
  });

  it('a release removes the folder and the holder file beside it', () => {
    const name = join(scratch(), 'thing.lock');
    const locks = new FolderLocks({ clock: new ManualClock(Date.now()), alive: () => true, ownPid: OWN_PID });
    locks.tryTake(name, policy('beside'), 'a');

    locks.release(name, 'a');

    expect({ folder: existsSync(name), holderFile: existsSync(`${name}.holder`) }).toEqual({ folder: false, holderFile: false });
  });

  it('a release of a folder that holds files keeps the folder and the holder file beside it', () => {
    const name = join(scratch(), 'thing.lock');
    const locks = new FolderLocks({ clock: new ManualClock(Date.now()), alive: () => true, ownPid: OWN_PID });
    locks.tryTake(name, policy('beside'), 'a');
    writeFileSync(join(name, 'stray'), '');

    locks.release(name, 'a');

    expect({ folder: existsSync(name), holderFile: existsSync(`${name}.holder`) }).toEqual({ folder: true, holderFile: true });
  });

  it.skipIf(process.getuid?.() === 0)('a release of a folder it cannot read keeps it', () => {
    const folder = scratch();
    const name = join(folder, 'thing.lock');
    const locks = new FolderLocks({ clock: new ManualClock(Date.now()), alive: () => true, ownPid: OWN_PID });
    locks.tryTake(name, policy('beside'), 'a');
    chmodSync(name, UNREADABLE);

    let thrown: unknown;
    try {
      locks.release(name, 'a');
    } catch (error) {
      thrown = error;
    } finally {
      for (const entry of readdirSync(folder)) chmodSync(join(folder, entry), READABLE);
    }

    expect({ thrown, folder: existsSync(name), holderFile: existsSync(`${name}.holder`) }).toEqual({ thrown: undefined, folder: true, holderFile: true });
  });

  it('a holder file beside the lock that names the inode of the lock but another modify time waits for the age of a half-made lock', async () => {
    const name = join(scratch(), 'thing.lock');
    mkdirSync(name);
    const made = statSync(name, { bigint: true });
    writeFileSync(`${name}.holder`, `${DEAD_PID}\n${made.ino}\nleft\n${made.mtimeNs + 1n}\n`);
    const clock = new ManualClock(Number(made.mtimeMs) + HALF_MADE_GRACE_MS - 1);
    const locks = new FolderLocks({ clock, alive: () => false, ownPid: OWN_PID });

    const young = locks.tryTake(name, policy('beside'), 'a');
    await clock.advance(2);
    const old = locks.tryTake(name, policy('beside'), 'a');

    expect([young, old]).toEqual([false, true]);
  });

  it.each<[LockPolicy['holderFile'], (name: string) => string]>([
    ['inside', (name) => readFileSync(join(name, 'owner'), 'utf8')],
    ['beside', (name) => readFileSync(`${name}.holder`, 'utf8').split('\n')[2] ?? ''],
  ])('a takeover leaves in place the fresh lock that another taker made after the stale lock was seen, with the holder file %s', (holderFile, tokenOf) => {
    const name = join(scratch(), 'thing.lock');
    const clock = new ManualClock(Date.now());
    let raced = false;
    const first = new FolderLocks({ clock, alive: () => false, ownPid: 202 });
    const alive = (pid: number) => {
      if (pid === DEAD_PID && !raced) {
        raced = true;
        first.tryTake(name, policy(holderFile), 'first');
      }
      return pid === 202;
    };
    const second = new FolderLocks({ clock, alive, ownPid: OWN_PID });
    new FolderLocks({ clock, alive: () => true, ownPid: DEAD_PID }).tryTake(name, policy(holderFile), 'dead');

    const taken = second.tryTake(name, policy(holderFile), 'second');

    expect({ taken, token: tokenOf(name) }).toEqual({ taken: false, token: 'first' });
  });
});
