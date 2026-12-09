import { stopDecision, type StopNames } from '../../../core/process-engine/rules/index.ts';
import type { Answerer } from '../../../core/process-engine/values/index.ts';
import {
  ACTOR_CALLED_STOPS,
  LISTED_PUSH_REPLY,
  listedPushLine,
  NAMED_STOPS,
  type NamedStop,
  ownStopReply,
  STOP_NEEDS_ONE_LINE,
  stoppedReply,
  type Suspension,
  unknownStopReply,
} from '../values/index.ts';

type NamedStopDecision =
  | { kind: 'suspend'; suspension: Suspension; reply: string }
  | { kind: 'listed'; logLine: string; reply: string }
  | { kind: 'refused'; reply: string };

const STOP_NAMES: StopNames = { known: NAMED_STOPS, agentCalled: ACTOR_CALLED_STOPS };

export function decideStop(name: string, line: string, answerer: Answerer): NamedStopDecision {
  const decision = stopDecision(STOP_NAMES, name, line, answerer);
  if (decision.kind === 'unknown') return { kind: 'refused', reply: unknownStopReply(name) };
  if (decision.kind === 'not-agent-called') return { kind: 'refused', reply: ownStopReply(name) };
  if (decision.kind === 'not-one-line') return { kind: 'refused', reply: STOP_NEEDS_ONE_LINE };
  if (decision.kind === 'listed') return { kind: 'listed', logLine: listedPushLine(decision.line), reply: LISTED_PUSH_REPLY };
  return { kind: 'suspend', suspension: { stop: name as NamedStop, detail: decision.line }, reply: stoppedReply(name) };
}
