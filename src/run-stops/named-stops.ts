import { stopDecision, type StopNames } from '../core/process-engine/rules/index.ts';
import type { Answerer } from '../core/process-engine/values/index.ts';

export const NAMED_STOPS = [
  'clarify',
  'reopened',
  'blocks',
  'gate-step',
  'loop-limit',
  'red-rounds',
  'agents-over-5',
  'public-push',
  'postmortem-actions',
  'permission-prompt',
  'stalled',
  'final-review',
  'close-stopped',
  'usage-limit',
  'foreign-line',
  'context-limit',
  'owner-words',
] as const;

export type NamedStop = (typeof NAMED_STOPS)[number];

export const ACTOR_CALLED_STOPS = [
  'reopened',
  'blocks',
  'gate-step',
  'red-rounds',
  'agents-over-5',
  'public-push',
  'postmortem-actions',
  'final-review',
  'close-stopped',
] as const satisfies readonly NamedStop[];

export type ActorCalledStop = (typeof ACTOR_CALLED_STOPS)[number];

export type Suspension = { stop: NamedStop; detail: string };

export function isNamedStop(name: string): name is NamedStop {
  return (NAMED_STOPS as readonly string[]).includes(name);
}

export function isActorCalledStop(name: string): name is ActorCalledStop {
  return (ACTOR_CALLED_STOPS as readonly string[]).includes(name);
}

export function suspendLine(suspension: Suspension): string {
  if (suspension.stop === 'usage-limit') return `run suspended: usage limit, resets ${suspension.detail}`;
  return `run suspended: ${suspension.stop}: ${suspension.detail}`;
}

export function stopOfSuspendLine(line: string): NamedStop | undefined {
  if (/run suspended: usage limit\b/.test(line)) return 'usage-limit';
  const match = /run suspended: ([a-z0-9-]+):/.exec(line);
  const name = match?.[1];
  return name !== undefined && isNamedStop(name) ? name : undefined;
}

export type StopDecision =
  | { kind: 'suspend'; suspension: Suspension; reply: string }
  | { kind: 'listed'; logLine: string; reply: string }
  | { kind: 'refused'; reply: string };

const STOP_NAMES: StopNames = { known: NAMED_STOPS, agentCalled: ACTOR_CALLED_STOPS };

export function decideStop(name: string, line: string, answerer: Answerer): StopDecision {
  const decision = stopDecision(STOP_NAMES, name, line, answerer);
  if (decision.kind === 'unknown') return { kind: 'refused', reply: `refused: '${name}' is no named stop. Use one of: ${NAMED_STOPS.join(', ')}` };
  if (decision.kind === 'not-agent-called') return { kind: 'refused', reply: `refused: the run itself stops with '${name}', an actor does not` };
  if (decision.kind === 'not-one-line') return { kind: 'refused', reply: 'refused: a stop needs one line that says why' };
  if (decision.kind === 'listed') {
    return {
      kind: 'listed',
      logLine: `not pushed, on the final review's list: ${decision.line}`,
      reply: "not stopped: with auto the push goes on the final review's list. Do not push, and go on.",
    };
  }
  return {
    kind: 'suspend',
    suspension: { stop: name as NamedStop, detail: decision.line },
    reply: `stopped: ${name}. End your step now.`,
  };
}
