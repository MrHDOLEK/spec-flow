import type { WordsInbox } from '../../../core/process-engine/operators/index.ts';
import { checkWords, type ToldWords } from '../../../core/process-engine/values/index.ts';
import { undeliveredWords, withoutTold } from '../reducers/index.ts';
import { OWNER_TOLD_DELIVERED, toldHash, toldLine } from '../values/index.ts';

type InboxNotes = {
  noteLog(note: string, line: string): Promise<void>;
  noteText(note: string): Promise<string | undefined>;
};

type InboxOptions = { notes: InboxNotes; noteOf(owner: string): string; told?(told: ToldWords): void };

function listOf(lists: Map<string, ToldWords[]>, owner: string): ToldWords[] {
  let list = lists.get(owner);
  if (!list) {
    list = [];
    lists.set(owner, list);
  }
  return list;
}

export class NoteInbox implements WordsInbox {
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
      const told = { asker: actor, words: checked.line, hash: toldHash(actor, checked.line) };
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
      await this.#options.notes.noteLog(this.#options.noteOf(told.asker), `${OWNER_TOLD_DELIVERED}${told.hash}`);
      withoutTold(listOf(this.#taken, told.asker), told.hash);
    });
  }

  requeue(actor: string): Promise<ToldWords[]> {
    return this.#inTurn(async () => {
      const note = this.#options.noteOf(actor);
      const waiting = undeliveredWords(await this.#options.notes.noteText(note), actor, note, this.#options.noteOf);
      for (const taken of this.#taken.get(actor) ?? []) withoutTold(waiting, taken.hash);
      this.#waiting.set(actor, waiting);
      return [...waiting];
    });
  }
}
