import type { RowStatus } from '#engine/values';

export type ChangeMark = 'missing' | 'ready';

export type TestsMark = 'unknown' | 'passed' | 'failed';

export type ReviewMark = 'unknown' | 'approved' | 'findings';

export type CodingState = {
  readonly id: string;
  readonly key: string;
  readonly task: string;
  readonly status: RowStatus;
  readonly pid: number;
  readonly change: ChangeMark;
  readonly tests: TestsMark;
  readonly review: ReviewMark;
  readonly rounds: number;
  readonly sentBack: readonly string[];
  readonly sessions: Readonly<Record<string, string>>;
};

export type CodingOpening = { readonly id: string; readonly key: string; readonly task: string; readonly pid: number };

export function newCodingState(opening: CodingOpening): CodingState {
  return { ...opening, status: 'running', change: 'missing', tests: 'unknown', review: 'unknown', rounds: 0, sentBack: [], sessions: {} };
}
