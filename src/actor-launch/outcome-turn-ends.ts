import type { ContextLimitEnd, TurnEnd } from '../core/process-engine/values/index.ts';
import type { ActorOutcome } from './actor-launch.ts';

export type ReachedLimit = Exclude<ContextLimitEnd, { kind: 'none' }>;

type HandOffMark = Extract<TurnEnd, { kind: 'context-limit' }>['handOff'];

export function reachedLimitOf(outcome: ActorOutcome): ReachedLimit | undefined {
  if (outcome.kind !== 'ended' || outcome.contextLimit === undefined || outcome.contextLimit.kind === 'none') return undefined;
  return outcome.contextLimit;
}

function handOffMark(limit: ReachedLimit): HandOffMark {
  if (limit.kind === 'restart') return 'restart';
  return limit.written ? 'written' : 'missing';
}

export function turnEndOf(outcome: ActorOutcome): TurnEnd {
  const session = outcome.sessionId;
  if (outcome.kind === 'interrupted') return { kind: 'interrupted', session };
  if (outcome.kind === 'failed') return { kind: 'failed', session, reason: outcome.reason };
  if (outcome.kind === 'suspended') return { kind: 'stopped', session, stop: outcome.suspension.stop };
  const limit = reachedLimitOf(outcome);
  if (limit !== undefined) return { kind: 'context-limit', session, handOff: handOffMark(limit) };
  return { kind: 'ended', session, text: outcome.text };
}
