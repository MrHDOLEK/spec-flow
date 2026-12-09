import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { folderVault } from '../adapters/notes-folder/folder-vault.fixture.ts';
import { guardedVault, recordLocks } from '../adapters/note-write-lock/index.ts';
import { MarkdownNoteRules, NOTES_LINT_FILE } from '../adapters/note-lint/index.ts';
import { DiskRepositoryFiles, diskSpecFiles } from '../adapters/spec-files/index.ts';
import { gitBranches, gitSpecClosing } from '../adapters/version-history/index.ts';
import { guardedTestGit } from '../adapters/version-history/git-repository.fixture.ts';
import { KnowledgeSource, vaultKnowledgeRecord } from '../adapters/vault-knowledge/index.ts';
import { MemoryVersionHistory } from '../core/process-engine/io/version-history.fixture.ts';
import type { TextClock } from '../lib/clock/index.ts';
import type { RecordLocks, SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { BOARD, type BoardLockSettings, boardLockPath, branchTagOf } from '../processes/spec-flow/values/index.ts';

export const SCRATCH_CLOCK: TextClock = {
  now: () => '2026-12-03 10:00',
  today: () => '2026-12-03',
};

export type ScratchFlow = {
  folder: string;
  vaultFolder: string;
  specRoot: string;
  boardLock: BoardLockSettings;
  ports: SpecFlowPorts;
};

export const SMALL_BOARD = '---\nkanban-plugin: basic\n---\n\n## Backlog\n\n## Developer\n\n## QA\n\n## Done\n';

export function scratchFlow(options: { clock?: TextClock; board?: string; locks?: RecordLocks | undefined } = {}): ScratchFlow {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-flow-')));
  const vaultFolder = join(folder, 'vault');
  const specRoot = join(folder, 'specs');
  mkdirSync(join(vaultFolder, 'Boards'), { recursive: true });
  mkdirSync(specRoot, { recursive: true });
  writeFileSync(join(vaultFolder, BOARD), options.board ?? SMALL_BOARD);
  const boardLock: BoardLockSettings = { path: boardLockPath(join(folder, 'locks'), 'Manager'), tries: 240, waitMs: 20, staleMinutes: 5 };
  const documents = guardedVault({ commands: folderVault(vaultFolder), folderOnDisk: join(folder, 'no-vault-on-disk'), retryMs: 0 });
  const ports: SpecFlowPorts = {
    documents,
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
    files: new DiskRepositoryFiles(),
    locks: options.locks ?? recordLocks('Manager', boardLock),
    noteRules: new MarkdownNoteRules(parse(readFileSync(NOTES_LINT_FILE, 'utf8'))),
    specFiles: diskSpecFiles,
    branches: gitBranches(guardedTestGit()),
    closing: gitSpecClosing(guardedTestGit(), process.env),
    knowledge: new KnowledgeSource(documents),
    knowledgeRecord: vaultKnowledgeRecord,
  };
  return { folder, vaultFolder, specRoot, boardLock, ports };
}
