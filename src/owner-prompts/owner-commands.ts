import type { ToldWords } from '../core/process-engine/values/index.ts';
import { errorText } from '../lib/error-text/index.ts';

export type RunPlace = {
  statusLines(): string[];
  working(): string[];
  known(): string[];
  finished(): string[];
  slicesAtWork(actor: string): string[];
  tell(owner: string, words: string): Promise<ToldWords>;
};

export const HELP_LINES = [
  'status: the actor, the step, the last tool call, each live process, the stall time left, the API-price estimate so far, and a row per actor and slice with its meter and idle time',
  'tell [<actor>] <words>: words for an actor at work. They go into its note first, steer its work and never answer a question',
  'help: these lines',
];

const TELL_USAGE = 'tell needs words: tell [<actor>] <words>';

function splitFirst(text: string): [string, string] {
  const trimmed = text.trim();
  const space = trimmed.search(/\s/);
  return space < 0 ? [trimmed, ''] : [trimmed.slice(0, space), trimmed.slice(space + 1).trim()];
}

async function tellEach(owners: string[], words: string, place: RunPlace): Promise<string[]> {
  try {
    for (const owner of owners) await place.tell(owner, words);
    return [`told ${owners.join(', ')}, waiting for their next tool call`];
  } catch (error) {
    return [errorText(error)];
  }
}

async function tell(rest: string, place: RunPlace): Promise<string[]> {
  if (rest === '') return [TELL_USAGE];
  const [first, after] = splitFirst(rest);
  const named = place.known().includes(first) || place.working().includes(first);
  const working = place.working();
  let owner: string;
  let words: string;
  if (named && place.finished().includes(first) && !working.includes(first)) {
    return [`${first} is finished. tell goes to an actor at work or still to come.`];
  }
  if (named && after === '') return [TELL_USAGE];
  const slices = named && !working.includes(first) ? place.slicesAtWork(first) : [];
  if (slices.length > 0) return tellEach(slices, after, place);
  if (named) {
    owner = first;
    words = after;
  } else if (working.length === 1 && working[0] !== undefined) {
    owner = working[0];
    words = rest;
  } else {
    const names = working.length > 0 ? working : place.known();
    return [`name the actor: tell <actor> <words>, one of ${names.join(', ')}`];
  }
  try {
    const told = await place.tell(owner, words);
    return [`told ${told.actor}, waiting for its next tool call`];
  } catch (error) {
    return [errorText(error)];
  }
}

export async function ownerCommand(line: string, place: RunPlace): Promise<string[]> {
  const [word, rest] = splitFirst(line);
  if (word === '') return [];
  if (word === 'status') return place.statusLines();
  if (word === 'help') return HELP_LINES;
  if (word === 'tell') return tell(rest, place);
  return [`unknown word: ${word}. Type help.`];
}
