import type { Documents, VersionHistory } from '../../../core/process-engine/io/index.ts';
import type { TextClock } from '../../../lib/clock/index.ts';
import type { BoardLockSettings, RepoPlace } from '../values/index.ts';

export type SpecFlowPorts = {
  documents: Documents;
  history: VersionHistory;
  vaultName: string;
  place: RepoPlace;
  clock: TextClock;
  boardLock: BoardLockSettings;
};
