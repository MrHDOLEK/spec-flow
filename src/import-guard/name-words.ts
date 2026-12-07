import { ENGINE_WORDS, METHOD_VERBS, PROCESS_WORDS, RUNNER_WORDS, type WordList } from './boundary-map.ts';

const LOWER_THEN_UPPER = /([a-z0-9])([A-Z])/g;
const UPPER_RUN_THEN_WORD = /([A-Z]+)([A-Z][a-z])/g;
const NOT_A_LETTER = /[^A-Za-z0-9]+/;
const PLURAL_ENDINGS = ['', 's', 'es'];

const LISTS: Readonly<Record<WordList, readonly string[]>> = { process: PROCESS_WORDS, engine: ENGINE_WORDS, runner: RUNNER_WORDS };

export function wordsOf(name: string): string[] {
  return name
    .replace(UPPER_RUN_THEN_WORD, '$1 $2')
    .replace(LOWER_THEN_UPPER, '$1 $2')
    .split(NOT_A_LETTER)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
}

function holdsAt(words: readonly string[], at: number, listed: readonly string[]): boolean {
  return listed.every((part, offset) => {
    const word = words[at + offset];
    const last = offset === listed.length - 1;
    return word !== undefined && (last ? PLURAL_ENDINGS.some((ending) => word === `${part}${ending}`) : word === part);
  });
}

export function refusedWord(name: string, refused: readonly WordList[], method: boolean): string | undefined {
  const all = wordsOf(name);
  const words = method && all[0] !== undefined && (METHOD_VERBS as readonly string[]).includes(all[0]) ? ['', ...all.slice(1)] : all;
  for (const list of refused) {
    for (const listed of LISTS[list]) {
      const parts = wordsOf(listed);
      if (words.some((_word, at) => holdsAt(words, at, parts))) return listed;
    }
  }
  return undefined;
}
