import type { DeepReadonly, EngineResult, TurnEnd } from '#engine/values';
import { CODING_STEP, type CodingState, type CodingStep, REVIEW_APPROVED, turnFailed, turnStopped } from '../values/index.ts';

export type ReviewVerdict = { readonly kind: 'approved' } | { readonly kind: 'findings'; readonly lines: readonly string[] };

export function nextCodingStep(state: DeepReadonly<CodingState>): CodingStep | undefined {
  if (state.review === 'approved') return undefined;
  if (state.change !== 'ready') return CODING_STEP.coder;
  if (state.tests !== 'passed') return CODING_STEP.tests;
  return CODING_STEP.review;
}

export function withinRounds(state: DeepReadonly<CodingState>, step: CodingStep, limit: number): boolean {
  return step !== CODING_STEP.coder || state.rounds < limit;
}

export function reviewVerdict(text: string): ReviewVerdict {
  const lines = text.trim().split('\n');
  if (lines[0]?.trim().toLowerCase() === REVIEW_APPROVED) return { kind: 'approved' };
  return { kind: 'findings', lines };
}

export function turnResult(step: CodingStep, end: TurnEnd): EngineResult | undefined {
  if (end.kind === 'ended') return undefined;
  if (end.kind === 'failed') return turnFailed(step, end.reason);
  return turnStopped(step, end.kind);
}
