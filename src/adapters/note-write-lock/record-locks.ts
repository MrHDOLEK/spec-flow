import { dirname } from 'node:path';
import type { RecordLocks } from '../../processes/spec-flow/io/index.ts';
import type { BoardLockSettings } from '../../processes/spec-flow/values/index.ts';
import { underBoardLock } from './board-lock.ts';
import { withNoteLock } from './note-lock.ts';

export function recordLocks(vault: string, boardLock: BoardLockSettings): RecordLocks {
  const place = { folder: dirname(boardLock.path), vault };
  return {
    note: (path, work) => withNoteLock(place, path, work),
    board: (work) => underBoardLock(boardLock, work),
  };
}
