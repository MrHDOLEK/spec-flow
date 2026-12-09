import type { ContextSource, Documents, VersionHistory } from '../../../core/process-engine/io/index.ts';
import type { TextClock } from '../../../lib/clock/index.ts';
import type { RepoPlace, Spec, WorktreeWord } from '../values/index.ts';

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

export interface SpecFiles {
  resolve(ports: SpecFlowPorts, id?: string): Promise<Spec>;
  boardCheck(ports: SpecFlowPorts): Promise<void>;
  openTicket(ports: SpecFlowPorts, spec: Spec): Promise<void>;
  projectHook(specRoot: string): string;
  fileNames(specRoot: string): readonly string[];
  worktreeWanted(specRoot: string, word: WorktreeWord): boolean;
  markDedicated(path: string): void;
}

export interface Branches {
  current(cwd: string, specRootOverride?: string): Promise<RepoPlace>;
  switched(place: RepoPlace, branch: string): Promise<RepoPlace>;
  inLinkedWorktree(repo: string): Promise<boolean>;
  worktreeOpened(place: RepoPlace, branch: string): Promise<RepoPlace>;
}

export type WorktreeClosing = { readonly closed: boolean; readonly text: string; readonly main?: string };

export type PullRequestText = { readonly title: string; readonly body: string };

export interface SpecClosing {
  commitSpec(repo: string, specPath: string, id: string): Promise<string | undefined>;
  pullRequest(place: RepoPlace, text: PullRequestText): Promise<string>;
  mainCheckout(repo: string): Promise<string>;
  closeWorktree(repo: string, branch: string | undefined): Promise<WorktreeClosing>;
}

export type KnowledgeAnswer = { code: number; text: string };

export type KnowledgeTicket = { id: string; ticketFolder: string };

export interface KnowledgeRecord {
  openRefusal(ports: SpecFlowPorts, ticketId: string): Promise<string>;
  write(ports: SpecFlowPorts, page: string, ticket: KnowledgeTicket): Promise<KnowledgeAnswer>;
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
  specFiles: SpecFiles;
  branches: Branches;
  closing: SpecClosing;
  knowledge: ContextSource;
  knowledgeRecord: KnowledgeRecord;
};
