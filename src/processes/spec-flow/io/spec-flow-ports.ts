import type { Documents, VersionHistory } from '../../../core/process-engine/io/index.ts';
import type { TextClock } from '../../../lib/clock/index.ts';
import type { RepoPlace } from '../values/index.ts';

export interface RepositoryFiles {
  read(path: string): string | undefined;
  write(path: string, text: string): void;
  has(path: string): boolean;
  makeFolder(path: string): void;
  specCards(specRoot: string): readonly string[];
}

export interface RecordLocks {
  note<T>(path: string, work: () => Promise<T>): Promise<T>;
  board<T>(work: () => Promise<T>): Promise<T>;
}

export interface NoteRules {
  fixedSection(section: string, body: string): string[];
  keptLines(section: string, oldBody: string): ReadonlySet<string>;
  refuseFaultySection(section: string, lines: readonly string[], kept?: ReadonlySet<string>): void;
  checkedSection(section: string, body: string, kept?: ReadonlySet<string>): string[];
  refuseFaultyLine(section: string, text: string): void;
}

export type SpecFlowPorts = {
  documents: Documents;
  history: VersionHistory;
  vaultName: string;
  place: RepoPlace;
  clock: TextClock;
  files: RepositoryFiles;
  locks: RecordLocks;
  noteRules: NoteRules;
};
