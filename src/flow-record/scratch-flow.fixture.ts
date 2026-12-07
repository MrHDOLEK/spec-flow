import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { folderVault } from '../vault-client/folder-vault.fixture.ts';
import { guardedVault } from '../vault-client/guarded-vault.ts';
import type { TextClock } from '../lib/clock/index.ts';
import { BOARD, type FlowContext, boardLockPath } from './flow-context.ts';
import { branchTagOf } from './repo-place.ts';

export const SCRATCH_CLOCK: TextClock = {
  now: () => '2026-12-03 10:00',
  today: () => '2026-12-03',
};

export type ScratchFlow = {
  folder: string;
  vaultFolder: string;
  specRoot: string;
  ctx: FlowContext;
};

export const SMALL_BOARD = '---\nkanban-plugin: basic\n---\n\n## Backlog\n\n## Developer\n\n## QA\n\n## Done\n';

export function scratchFlow(options: { clock?: TextClock; board?: string } = {}): ScratchFlow {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-flow-')));
  const vaultFolder = join(folder, 'vault');
  const specRoot = join(folder, 'specs');
  mkdirSync(join(vaultFolder, 'Boards'), { recursive: true });
  mkdirSync(specRoot, { recursive: true });
  writeFileSync(join(vaultFolder, BOARD), options.board ?? SMALL_BOARD);
  const ctx: FlowContext = {
    vault: guardedVault({ commands: folderVault(vaultFolder), folderOnDisk: join(folder, 'no-vault-on-disk'), retryMs: 0 }),
    vaultName: 'Manager',
    place: {
      repo: folder,
      repoName: 'x',
      specRoot,
      branch: 'main',
      branchTag: branchTagOf('main'),
      specRootOverride: specRoot,
    },
    clock: options.clock ?? SCRATCH_CLOCK,
    boardLock: { path: boardLockPath(join(folder, 'locks'), 'Manager'), tries: 240, waitMs: 20, staleMinutes: 5 },
  };
  return { folder, vaultFolder, specRoot, ctx };
}
