import { createHash } from 'node:crypto';
import type { ActorInbox } from '../core/process-engine/operators/index.ts';
import { OWNER_TOLD, OWNER_TOLD_DELIVERED } from '../processes/spec-flow/values/index.ts';
import type { ToldWords } from '../core/process-engine/values/index.ts';
import { lineText, logLines } from '../flow-record/note-format.ts';
import { checkWords } from './owner-words.ts';

export type InboxNotes = {
  noteLog(note: string, line: string): Promise<void>;
  noteText(note: string): Promise<string | undefined>;
};

export type InboxOptions = { notes: InboxNotes; noteOf(owner: string): string; told?(told: ToldWords): void };

export const OWNER_KEY_MARK = '@';
export const HASH_LENGTH = 12;

type ToldEntry = { owner: string; words: string };

export function toldHash(owner: string, words: string): string {
  return createHash('sha256').update(`${owner}\n${words}`).digest('hex').slice(0, HASH_LENGTH);
}

export function toldLine(owner: string, note: string, words: string): string {
  const keyed = owner !== note || words.startsWith(OWNER_KEY_MARK);
  return keyed ? `${OWNER_TOLD}${OWNER_KEY_MARK}${owner} ${words}` : `${OWNER_TOLD}${words}`;
}

function toldEntry(rest: string, note: string, noteOf: (owner: string) => string): ToldEntry {
  const space = rest.indexOf(' ');
  if (!rest.startsWith(OWNER_KEY_MARK) || space < 0) return { owner: note, words: rest };
  const key = rest.slice(OWNER_KEY_MARK.length, space);
  const ownsKey = key === note || noteOf(key) === note;
  return ownsKey ? { owner: key, words: rest.slice(space + 1) } : { owner: note, words: rest };
}

function removeOne(list: ToldWords[], hash: string): void {
  const index = list.findIndex((told) => told.hash === hash);
  if (index >= 0) list.splice(index, 1);
}

export function undeliveredWords(
  noteText: string | undefined,
  owner: string,
  note: string,
  noteOf: (owner: string) => string,
): ToldWords[] {
  const waiting: ToldWords[] = [];
  for (const line of logLines(noteText)) {
    const text = lineText(line);
    if (text.startsWith(OWNER_TOLD_DELIVERED)) {
      removeOne(waiting, text.slice(OWNER_TOLD_DELIVERED.length).trim());
      continue;
    }
    if (!text.startsWith(OWNER_TOLD)) continue;
    const entry = toldEntry(text.slice(OWNER_TOLD.length), note, noteOf);
    if (entry.owner === owner) waiting.push({ actor: owner, words: entry.words, hash: toldHash(owner, entry.words) });
  }
  return waiting;
}

function listOf(lists: Map<string, ToldWords[]>, owner: string): ToldWords[] {
  let list = lists.get(owner);
  if (!list) {
    list = [];
    lists.set(owner, list);
  }
  return list;
}

export class NoteInbox implements ActorInbox {
  readonly #options: InboxOptions;
  readonly #waiting = new Map<string, ToldWords[]>();
  readonly #taken = new Map<string, ToldWords[]>();
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: InboxOptions) {
    this.#options = options;
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#turn.then(work, work);
    this.#turn = next.catch(() => undefined);
    return next;
  }

  tell(actor: string, words: string): Promise<ToldWords> {
    const checked = checkWords(words);
    if (checked.kind === 'refused') return Promise.reject(new Error(checked.message));
    return this.#inTurn(async () => {
      const note = this.#options.noteOf(actor);
      await this.#options.notes.noteLog(note, toldLine(actor, note, checked.line));
      const told = { actor, words: checked.line, hash: toldHash(actor, checked.line) };
      listOf(this.#waiting, actor).push(told);
      this.#options.told?.(told);
      return told;
    });
  }

  waiting(actor: string): ToldWords[] {
    return [...(this.#waiting.get(actor) ?? [])];
  }

  take(actor: string): ToldWords[] {
    const taken = listOf(this.#waiting, actor).splice(0);
    listOf(this.#taken, actor).push(...taken);
    return taken;
  }

  delivered(told: ToldWords): Promise<void> {
    return this.#inTurn(async () => {
      await this.#options.notes.noteLog(this.#options.noteOf(told.actor), `${OWNER_TOLD_DELIVERED}${told.hash}`);
      removeOne(listOf(this.#taken, told.actor), told.hash);
    });
  }

  requeue(actor: string): Promise<ToldWords[]> {
    return this.#inTurn(async () => {
      const note = this.#options.noteOf(actor);
      const waiting = undeliveredWords(await this.#options.notes.noteText(note), actor, note, this.#options.noteOf);
      for (const taken of this.#taken.get(actor) ?? []) removeOne(waiting, taken.hash);
      this.#waiting.set(actor, waiting);
      return [...waiting];
    });
  }
}
