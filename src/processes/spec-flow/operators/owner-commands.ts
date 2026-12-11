import type { ToldWords } from '#engine/values';
import { errorText } from '#lib/error-text';
import {
  COMMAND_MARK,
  finishedTold,
  forwardTargetRefusal,
  HELP_LINES,
  nameTheTold,
  OWNER_COMMANDS,
  storedKeyOf,
  TELL_USAGE,
  toldEachReply,
  toldOneReply,
  unknownCommandText,
  unknownTargetRefusal,
} from '../values/index.ts';

export type RunPlace = {
  statusLines(): string[];
  working(): string[];
  known(): string[];
  finished(): string[];
  slicesAtWork(actor: string): string[];
  tell(owner: string, words: string): Promise<ToldWords>;
  rename(words: string): Promise<string[]>;
};

export type OwnerCommandLine = { readonly name: string; readonly line: string };

export type TellOutcome = { readonly kind: 'told'; readonly reply: string } | { readonly kind: 'refused'; readonly reason: string };

const SPACE = /\s/;

function splitFirst(text: string): [string, string] {
  const trimmed = text.trim();
  const space = trimmed.search(SPACE);
  return space < 0 ? [trimmed, ''] : [trimmed.slice(0, space), trimmed.slice(space + 1).trim()];
}

function withoutMark(line: string): string {
  return line.startsWith(COMMAND_MARK) ? line.slice(COMMAND_MARK.length) : line;
}

export function commandLineOf(line: string): OwnerCommandLine | undefined {
  const trimmed = line.trim();
  if (trimmed.startsWith(COMMAND_MARK)) {
    const command = withoutMark(trimmed);
    const [word] = splitFirst(command);
    const row = OWNER_COMMANDS.find((listed) => listed.name === word);
    return row === undefined ? undefined : { name: row.name, line: command };
  }
  const alone = OWNER_COMMANDS.find((listed) => listed.bare === 'alone' && listed.name === trimmed);
  return alone === undefined ? undefined : { name: alone.name, line: trimmed };
}

function finishedNow(place: RunPlace, name: string): boolean {
  return place.finished().includes(name) && !place.working().includes(name);
}

function targetKey(target: string): string {
  const stored = storedKeyOf(target);
  return stored !== undefined && stored.rest === '' ? stored.key : target.trim();
}

export async function tellTo(place: RunPlace, target: string, line: string): Promise<TellOutcome> {
  const key = targetKey(target);
  if (key === '' || SPACE.test(key)) return { kind: 'refused', reason: forwardTargetRefusal(target) };
  const working = place.working();
  if (!place.known().includes(key) && !working.includes(key)) return { kind: 'refused', reason: unknownTargetRefusal(key, working) };
  if (finishedNow(place, key)) return { kind: 'refused', reason: finishedTold(key) };
  const slices = working.includes(key) ? [] : place.slicesAtWork(key);
  try {
    if (slices.length > 0) {
      for (const slice of slices) await place.tell(slice, line);
      return { kind: 'told', reply: toldEachReply(slices) };
    }
    const told = await place.tell(key, line);
    return { kind: 'told', reply: toldOneReply(told.asker) };
  } catch (error) {
    return { kind: 'refused', reason: errorText(error) };
  }
}

function shownOutcome(outcome: TellOutcome): string {
  return outcome.kind === 'told' ? outcome.reply : outcome.reason;
}

export async function toldWhole(place: RunPlace, line: string): Promise<string[]> {
  const working = place.working();
  const [only] = working;
  if (working.length !== 1 || only === undefined) return [nameTheTold(working.length > 0 ? working : place.known())];
  return [shownOutcome(await tellTo(place, only, line))];
}

async function tell(rest: string, place: RunPlace): Promise<string[]> {
  if (rest === '') return [TELL_USAGE];
  const stored = storedKeyOf(rest);
  const [first, after] = stored === undefined ? splitFirst(rest) : [stored.key, stored.rest];
  const named = place.known().includes(first) || place.working().includes(first);
  if (!named) return toldWhole(place, rest);
  if (after === '' && !finishedNow(place, first)) return [TELL_USAGE];
  return [shownOutcome(await tellTo(place, first, after))];
}

export async function ownerCommand(line: string, place: RunPlace): Promise<string[]> {
  const [word, rest] = splitFirst(withoutMark(line.trim()));
  if (word === '') return [];
  if (word === 'status') return place.statusLines();
  if (word === 'help') return HELP_LINES;
  if (word === 'tell') return tell(rest, place);
  if (word === 'rename') return place.rename(rest);
  return [unknownCommandText(word)];
}
