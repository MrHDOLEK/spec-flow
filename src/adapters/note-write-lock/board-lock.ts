import { randomUUID } from 'node:crypto';
import { FolderLocks, type LockPolicy } from '../../lib/folder-lock/index.ts';
import { SystemClock } from '../../lib/clock/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';
import { type BoardLockSettings, FlowFailure } from '../../processes/spec-flow/values/index.ts';

const boardLocks = new FolderLocks({ clock: new SystemClock(), alive, ownPid: process.pid });

function boardPolicy(settings: BoardLockSettings): LockPolicy {
  const staleMs = settings.staleMinutes * 60_000;
  return {
    holderFile: 'beside',
    halfMadeMs: staleMs,
    liveHolderMs: staleMs,
    strayOwnPid: 'live',
    tries: settings.tries,
    waitMs: settings.waitMs,
    busy: (path) => new FlowFailure(`the board is locked: ${path}`),
  };
}

export function underBoardLock<T>(settings: BoardLockSettings, work: () => Promise<T>): Promise<T> {
  const token = randomUUID();
  return boardLocks.hold(settings.path, boardPolicy(settings), token, work);
}
