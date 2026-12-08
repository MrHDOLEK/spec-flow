import { handOffMarkOf, type ReachedLimit, type TurnEnd } from '../core/process-engine/values/index.ts';
import type { ActorOutcome } from './actor-launch.ts';

export type { ReachedLimit } from '../core/process-engine/values/index.ts';

export function reachedLimitOf(outcome: ActorOutcome): ReachedLimit | undefined {
  if (outcome.kind !== 'ended' || outcome.contextLimit === undefined || outcome.contextLimit.kind === 'none') return undefined;
  return outcome.contextLimit;
}

export function turnEndOf(outcome: ActorOutcome): TurnEnd {
  const session = outcome.sessionId;
  if (outcome.kind === 'interrupted') return { kind: 'interrupted', session };
  if (outcome.kind === 'failed') return { kind: 'failed', session, reason: outcome.reason };
  if (outcome.kind === 'suspended') return { kind: 'stopped', session, stop: outcome.suspension.stop };
  const limit = reachedLimitOf(outcome);
  if (limit !== undefined) return { kind: 'context-limit', session, handOff: handOffMarkOf(limit) };
  return { kind: 'ended', session, text: outcome.text };
}
