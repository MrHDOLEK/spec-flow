export const CODING_PROCESS = 'coding';

export const CODING_TABLE = 'coding_snapshots';

export const CODING_STEP = { coding: 'coding', coder: 'coder', tests: 'tests', review: 'review' } as const;

export type CodingStep = (typeof CODING_STEP)['coder' | 'tests' | 'review'];

export const CODING_RUNNER = { coder: 'coder', reviewer: 'reviewer' } as const;

export type CodingRunner = (typeof CODING_RUNNER)[keyof typeof CODING_RUNNER];

export const CODING_BRIEF = { coder: 'coder', reviewer: 'reviewer' } as const;

export const TEST_COMMAND_WORK = 'test-command';

export const CODING_ROUND_LIMIT = 3;

export function codingKeyOf(task: string): string {
  return `${CODING_PROCESS}-${task}`;
}
