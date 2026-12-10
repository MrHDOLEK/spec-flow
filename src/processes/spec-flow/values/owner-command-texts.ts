export type OwnerCommandRow = {
  readonly name: string;
  readonly usage: string;
  readonly description: string;
  readonly bare: 'alone' | 'never';
};

export const OWNER_COMMANDS: readonly OwnerCommandRow[] = [
  { name: 'status', usage: '/status', description: 'the actors at work, their meters and the stall time left', bare: 'alone' },
  { name: 'help', usage: '/help', description: 'the commands and the keys', bare: 'alone' },
  { name: 'tell', usage: '/tell [<actor>] <words>', description: 'words for an actor at work, read at its next tool call', bare: 'never' },
];

export const HELP_LINES = [
  'status: the actor, the step, the last tool call, each live process, the stall time left, the API-price estimate so far, and a row per actor and slice with its meter and idle time',
  'tell [<actor>] <words>: words for an actor at work. They go into its note first, steer its work and never answer a question',
  'help: these lines',
];

export const TELL_USAGE = 'tell needs words: tell [<actor>] <words>';

export function toldOneReply(name: string): string {
  return `told ${name}, waiting for its next tool call`;
}

export function toldEachReply(names: readonly string[]): string {
  return `told ${names.join(', ')}, waiting for their next tool call`;
}

export function finishedTold(name: string): string {
  return `${name} is finished. tell goes to an actor at work or still to come.`;
}

export function nameTheTold(names: readonly string[]): string {
  return `name the actor: tell <actor> <words>, one of ${names.join(', ')}`;
}
