import { RUN_NAME_LIMIT } from './run-names.ts';

export type OwnerCommandRow = {
  readonly name: string;
  readonly usage: string;
  readonly description: string;
  readonly bare: 'alone' | 'never';
};

export const COMMAND_MARK = '/';

export const TOLD_COMMAND = 'tell';

export const RENAME_COMMAND = `${COMMAND_MARK}rename <words>`;

export const OWNER_COMMANDS: readonly OwnerCommandRow[] = [
  { name: 'status', usage: '/status', description: 'the actors at work, their meters and the stall time left', bare: 'alone' },
  { name: 'help', usage: '/help', description: 'the commands and the keys', bare: 'alone' },
  { name: TOLD_COMMAND, usage: '/tell [<actor>] <words>', description: 'words for an actor at work, read at its next tool call', bare: 'never' },
  { name: 'rename', usage: RENAME_COMMAND, description: 'a name for this run, shown in the title of each pane', bare: 'never' },
];

export const HELP_LINES = [
  ...OWNER_COMMANDS.map((row) => `${row.usage}: ${row.description}`),
  'a line that is just status or help runs it without /',
  'any other line goes to the desk: it answers you, or passes your whole line to one actor',
  'keys: / opens the commands, Esc interrupts, Shift+Tab switches the mode',
];

export const TELL_USAGE = '/tell needs words: /tell [<actor>] <words>';

export const RENAME_USAGE = `${COMMAND_MARK}rename <words>: a name of 1 to ${RUN_NAME_LIMIT} characters for this run`;

export function runNameLine(runName: string | undefined): string {
  return `run name: ${runName ?? 'none'}`;
}

export function renamedReply(title: string): string {
  return `renamed: ${title}`;
}

export const RUN_ENDING_REASON = 'the run is ending';

export function nameRefused(reason: string): string {
  return `name refused: ${reason}`;
}

export function toldOneReply(name: string): string {
  return `told ${name}, waiting for its next tool call`;
}

export function toldEachReply(names: readonly string[]): string {
  return `told ${names.join(', ')}, waiting for their next tool call`;
}

export function finishedTold(name: string): string {
  return `${name} is finished. /tell goes to an actor at work or still to come.`;
}

export function nameTheTold(names: readonly string[]): string {
  return `name the actor: /tell <actor> <words>, one of ${names.join(', ')}`;
}

export function unknownCommandText(word: string): string {
  return `unknown command: ${COMMAND_MARK}${word}. The commands: ${OWNER_COMMANDS.map((row) => row.usage).join(', ')}`;
}
