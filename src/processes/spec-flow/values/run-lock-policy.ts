import type { LockPolicy } from '../../../lib/folder-lock/index.ts';

export const RUN_LOCK_POLICY: LockPolicy = {
  holderFile: 'inside',
  liveHolderMs: Number.POSITIVE_INFINITY,
  strayOwnPid: 'dead',
  tries: 1,
  waitMs: 0,
  busy: (name) => new Error(`the run lock ${name} is held`),
};
