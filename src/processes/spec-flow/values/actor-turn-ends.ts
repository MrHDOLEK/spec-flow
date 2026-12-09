import { handOffMarkOf, type ReachedLimit, type TurnEnd, turnStopOf } from '../../../core/process-engine/values/index.ts';
import type { ActorOutcome } from './actor-turns.ts';

type EndedLaunch = { ended(outcome: ActorOutcome): void };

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

export function reportedEnd(launch: EndedLaunch, outcome: ActorOutcome): TurnEnd {
  launch.ended(outcome);
  return turnEndOf(outcome);
}

export function stoppedTurnEnd(launch: EndedLaunch, outcome: ActorOutcome, signal: AbortSignal): TurnEnd {
  const end = reportedEnd(launch, outcome);
  const stop = signal.aborted ? turnStopOf(signal) : undefined;
  if (stop?.kind !== 'abort' || (end.kind !== 'ended' && end.kind !== 'failed')) return end;
  return { kind: 'aborted', session: end.session, by: stop.by };
}
