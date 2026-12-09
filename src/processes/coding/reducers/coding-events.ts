import type { DeepReadonly, EngineResult, RowStatus, StateEvent } from '#engine/values';
import type { CodingState, CodingStep } from '../values/index.ts';

type CodingEvent = StateEvent<CodingState>;

export function changeReady(state: DeepReadonly<CodingState>): CodingEvent {
  return { kind: 'fields-set', fields: { change: 'ready', rounds: state.rounds + 1, tests: 'unknown', review: 'unknown', sentBack: [] } };
}

export function testsPassed(): CodingEvent {
  return { kind: 'fields-set', fields: { tests: 'passed' } };
}

export function testsFailed(lastLines: readonly string[]): CodingEvent {
  return { kind: 'fields-set', fields: { change: 'missing', tests: 'failed', sentBack: lastLines } };
}

export function reviewApproved(): CodingEvent {
  return { kind: 'fields-set', fields: { review: 'approved' } };
}

export function reviewFound(findings: readonly string[]): CodingEvent {
  return { kind: 'fields-set', fields: { change: 'missing', tests: 'unknown', review: 'findings', sentBack: findings } };
}

export function sessionKept(step: CodingStep, session: string): CodingEvent {
  return { kind: 'entry-set', field: 'sessions', key: step, entry: session };
}

function rowStatusOf(result: EngineResult): RowStatus {
  if (result.status === 'success') return 'success';
  if (result.status === 'suspended' || result.status === 'continue') return 'suspended';
  return 'failed';
}

export function codingEnded(result: EngineResult): CodingEvent {
  return { kind: 'fields-set', fields: { status: rowStatusOf(result) } };
}
