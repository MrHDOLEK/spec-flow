import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { folderVault } from '../adapters/notes-folder/folder-vault.fixture.ts';
import { guardedVault } from '../adapters/note-write-lock/index.ts';
import { MemoryVersionHistory } from '../core/process-engine/io/version-history.fixture.ts';
import type { TextClock } from '../lib/clock/index.ts';
import type { SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { BOARD, boardLockPath } from '../processes/spec-flow/values/index.ts';
import { branchTagOf } from '../adapters/version-history/index.ts';

export const SCRATCH_CLOCK: TextClock = {
  now: () => '2026-12-03 10:00',
  today: () => '2026-12-03',
};

export type ScratchFlow = {
  folder: string;
  vaultFolder: string;
  specRoot: string;
  ports: SpecFlowPorts;
};

export const SMALL_BOARD = '---\nkanban-plugin: basic\n---\n\n## Backlog\n\n## Developer\n\n## QA\n\n## Done\n';

export function scratchFlow(options: { clock?: TextClock; board?: string } = {}): ScratchFlow {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-flow-')));
  const vaultFolder = join(folder, 'vault');
  const specRoot = join(folder, 'specs');
  mkdirSync(join(vaultFolder, 'Boards'), { recursive: true });
  mkdirSync(specRoot, { recursive: true });
  writeFileSync(join(vaultFolder, BOARD), options.board ?? SMALL_BOARD);
  const ports: SpecFlowPorts = {
    documents: guardedVault({ commands: folderVault(vaultFolder), folderOnDisk: join(folder, 'no-vault-on-disk'), retryMs: 0 }),
    history: new MemoryVersionHistory(folder),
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
  return { folder, vaultFolder, specRoot, ports };
}
