import type { ToldWords } from '../../../core/process-engine/values/index.ts';
import { lineText, logLines, OWNER_KEY_MARK, OWNER_TOLD, OWNER_TOLD_DELIVERED, toldHash } from '../values/index.ts';

type ToldEntry = { owner: string; words: string };

function toldEntry(rest: string, note: string, noteOf: (owner: string) => string): ToldEntry {
  const space = rest.indexOf(' ');
  if (!rest.startsWith(OWNER_KEY_MARK) || space < 0) return { owner: note, words: rest };
  const key = rest.slice(OWNER_KEY_MARK.length, space);
  const ownsKey = key === note || noteOf(key) === note;
  return ownsKey ? { owner: key, words: rest.slice(space + 1) } : { owner: note, words: rest };
}

export function withoutTold(list: ToldWords[], hash: string): void {
  const index = list.findIndex((told) => told.hash === hash);
  if (index >= 0) list.splice(index, 1);
}

export function undeliveredWords(noteText: string | undefined, owner: string, note: string, noteOf: (owner: string) => string): ToldWords[] {
  const waiting: ToldWords[] = [];
  for (const line of logLines(noteText)) {
    const text = lineText(line);
    if (text.startsWith(OWNER_TOLD_DELIVERED)) {
      withoutTold(waiting, text.slice(OWNER_TOLD_DELIVERED.length).trim());
      continue;
    }
    if (!text.startsWith(OWNER_TOLD)) continue;
    const entry = toldEntry(text.slice(OWNER_TOLD.length), note, noteOf);
    if (entry.owner === owner) waiting.push({ asker: owner, words: entry.words, hash: toldHash(owner, entry.words) });
  }
  return waiting;
}
