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

export type Suspension = { stop: NamedStop; detail: string };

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

function isNamedStop(name: string): name is NamedStop {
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

export function unknownStopReply(name: string): string {
  return `refused: '${name}' is no named stop. Use one of: ${NAMED_STOPS.join(', ')}`;
}

export function ownStopReply(name: string): string {
  return `refused: the run itself stops with '${name}', an actor does not`;
}

export const STOP_NEEDS_ONE_LINE = 'refused: a stop needs one line that says why';

export function listedPushLine(line: string): string {
  return `not pushed, on the final review's list: ${line}`;
}

export const LISTED_PUSH_REPLY = "not stopped: with auto the push goes on the final review's list. Do not push, and go on.";

export function stoppedReply(name: string): string {
  return `stopped: ${name}. End your step now.`;
}
