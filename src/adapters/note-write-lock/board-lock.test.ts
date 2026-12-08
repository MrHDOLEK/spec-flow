import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type BoardLockSettings } from '../../processes/spec-flow/values/index.ts';
import { underBoardLock } from './board-lock.ts';

const BOARD_LOCK_MODULE = new URL('./board-lock.ts', import.meta.url).href;
const HOLDER_CODE = `
const { underBoardLock } = await import(process.argv[1]);
setInterval(() => {}, 60_000);
await underBoardLock(JSON.parse(process.argv[2]), async () => {
  process.stdout.write('held\\n');
  await new Promise(() => {});
});
`;

const BARE_LOCK_AGE_MS = 60_000;

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function boardLockIn(tries: number): BoardLockSettings {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-board-lock-')));
  folders.push(folder);
  return { path: join(folder, 'board-Manager.lock'), tries, waitMs: 5, staleMinutes: 5 };
}

function holderLines(settings: BoardLockSettings): string[] {
  const holder = `${settings.path}.holder`;
  return existsSync(holder) ? readFileSync(holder, 'utf8').trim().split('\n') : [];
}

async function killedHolder(settings: BoardLockSettings): Promise<void> {
  const child = spawn(process.execPath, ['--input-type=module', '-e', HOLDER_CODE, BOARD_LOCK_MODULE, JSON.stringify(settings)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(child.stdout, 'data');
  child.kill('SIGKILL');
  await once(child, 'exit');
}

describe('board lock', () => {
  it('board lock folder stays empty, and its holder file beside it names the pid and the folder inode', async () => {
    const settings = boardLockIn(1);

    const seen = await underBoardLock(settings, async () => ({
      inside: readdirSync(settings.path),
      holder: holderLines(settings).slice(0, 2),
      inode: String(statSync(settings.path, { bigint: true }).ino),
    }));

    expect(seen).toEqual({ inside: [], holder: [String(process.pid), seen.inode], inode: seen.inode });
  });

  it('board lock left by a killed holder is taken over at once', async () => {
    const settings = boardLockIn(1);
    await killedHolder(settings);

    const taken = underBoardLock(settings, async () => holderLines(settings)[0]);

    await expect(taken).resolves.toBe(String(process.pid));
  });

  it('board lock made by a bare mkdir and younger than the stale time is not taken', async () => {
    const settings = boardLockIn(1);
    mkdirSync(settings.path);
    const madeAt = new Date(statSync(settings.path).mtimeMs - BARE_LOCK_AGE_MS);
    utimesSync(settings.path, madeAt, madeAt);

    const taken = underBoardLock(settings, async () => 'taken');

    await expect(taken).rejects.toThrow(`the board is locked: ${settings.path}`);
  });
});
