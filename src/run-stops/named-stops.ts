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

export type StopRequest =
  | { kind: 'accepted'; stop: ActorCalledStop; line: string }
  | { kind: 'refused'; message: string };

export type Suspension = { stop: NamedStop; detail: string };

const ONE_LINE = /^[^\n\r]*$/;

export function isNamedStop(name: string): name is NamedStop {
  return (NAMED_STOPS as readonly string[]).includes(name);
}

export function isActorCalledStop(name: string): name is ActorCalledStop {
  return (ACTOR_CALLED_STOPS as readonly string[]).includes(name);
}

export function stopRequest(name: string, line: string): StopRequest {
  if (!isNamedStop(name)) {
    return { kind: 'refused', message: `refused: '${name}' is no named stop. Use one of: ${NAMED_STOPS.join(', ')}` };
  }
  if (!isActorCalledStop(name)) {
    return { kind: 'refused', message: `refused: the run itself stops with '${name}', an actor does not` };
  }
  if (line.trim() === '' || !ONE_LINE.test(line)) {
    return { kind: 'refused', message: 'refused: a stop needs one line that says why' };
  }
  return { kind: 'accepted', stop: name, line: line.trim() };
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

export function decideStop(name: string, line: string, auto: boolean): StopDecision {
  const request = stopRequest(name, line);
  if (request.kind === 'refused') return { kind: 'refused', reply: request.message };
  if (request.stop === 'public-push' && auto) {
    return {
      kind: 'listed',
      logLine: `not pushed, on the final review's list: ${request.line}`,
      reply: "not stopped: with auto the push goes on the final review's list. Do not push, and go on.",
    };
  }
  return {
    kind: 'suspend',
    suspension: { stop: request.stop, detail: request.line },
    reply: `stopped: ${request.stop}. End your step now.`,
  };
}
