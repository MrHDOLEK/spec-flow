import type {
  AskedQuestion,
  DeepReadonly,
  DocumentsBackendKind,
  RowStatus,
  Sequences,
  StateEvent,
  StateNames,
  StatePlaces,
} from '../../../core/process-engine/values/index.ts';
import { statePlaces } from '../../../core/process-engine/values/index.ts';
import type { NamedStop } from './named-stops.ts';

export type PendingPrompt =
  | { kind: 'question'; owner: string; noteActor: string; sessionId: string; questions: AskedQuestion[] }
  | {
      kind: 'permission';
      owner: string;
      noteActor: string;
      sessionId: string;
      tool: string;
      inputHash: string;
      title: string;
      detail: string;
    }
  | { kind: 'words'; owner: string; noteActor: string; sessionId: string };

export type SessionRecord = { sessionId: string; worktree?: string; role: string; noteActor: string; done?: boolean };

export type WrittenLine = { note: string; line: string };

export type RunSnapshot = {
  runId: string;
  specId: string;
  status: RowStatus;
  pid: number;
  actor: string;
  step: string;
  stop?: NamedStop;
  stopDetail?: string;
  openQuestions: string[];
  queue: PendingPrompt[];
  sessions: Record<string, SessionRecord>;
  writtenLines: WrittenLine[];
  checkedAt: string;
  checkedCounts: Record<string, number>;
  auto: boolean;
  autonomy?: string;
  findings: Record<string, string>;
  postmortem: 'none' | 'entry' | 'ended' | 'done';
  postmortemEntry?: string;
  sequences?: Sequences;
  slicesJoined?: boolean;
  mastraRunId?: string;
  notesBackend?: DocumentsBackendKind;
  notesFolder?: string;
  vaultName?: string;
};

export type RunEvent = StateEvent<RunSnapshot>;

export type RunOpening = { readonly runId: string; readonly pid: number; readonly at: string };

export type RunFields = { readonly id: string; readonly status: RowStatus; readonly pid: number };

export const SPEC_RUN_TABLE = 'spec_run_snapshots';

const SPEC_RUN_STATE: StateNames = { folder: 'spec-run', store: 'spec-run.db' };

export function runStatePlaces(home: string): StatePlaces {
  return statePlaces(home, SPEC_RUN_STATE);
}

export function runIdOf(specId: string, at: number, pid: number): string {
  return `${specId}-${at.toString(36)}-${pid}`;
}

export function newSnapshot(specId: string, auto: boolean, opening: RunOpening): RunSnapshot {
  return {
    runId: opening.runId,
    specId,
    status: 'running',
    pid: opening.pid,
    actor: '',
    step: '',
    openQuestions: [],
    queue: [],
    sessions: {},
    writtenLines: [],
    checkedAt: opening.at,
    checkedCounts: {},
    auto,
    findings: {},
    postmortem: 'none',
  };
}

export function runFields(snapshot: DeepReadonly<RunSnapshot>): RunFields {
  return { id: snapshot.runId, status: snapshot.status, pid: snapshot.pid };
}

export function statusLine(snapshot: DeepReadonly<RunSnapshot>, status: RowStatus): string {
  const place = [snapshot.actor && `actor ${snapshot.actor}`, snapshot.step && `step ${snapshot.step}`].filter(Boolean).join(', ');
  const stop = snapshot.stop ? `, stop ${snapshot.stop}: ${snapshot.stopDetail ?? ''}` : '';
  const questions = snapshot.openQuestions.length > 0 ? `, open questions ${snapshot.openQuestions.join(' ')}` : '';
  return `${snapshot.specId} ${status}${place ? `, ${place}` : ''}${stop}${questions} (run ${snapshot.runId}, pid ${snapshot.pid})`;
}
