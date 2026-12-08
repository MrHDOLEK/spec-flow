export type WordsCheck = { kind: 'line'; line: string } | { kind: 'refused'; message: string };

const ESCAPE_PAIR = /\\[nt]/;
const LINE_BREAKS = /[\r\n]+/g;
const SPACES = /\s+/g;

const ESCAPE_PAIR_REFUSED = 'A backslash before n or t becomes a line break or a tab in the saved text. Type it again without that pair.';
const NO_WORDS_REFUSED = 'An answer needs words. Type it again.';

export function checkWords(words: string): WordsCheck {
  if (ESCAPE_PAIR.test(words)) return { kind: 'refused', message: ESCAPE_PAIR_REFUSED };
  const line = words.replace(LINE_BREAKS, ' ').replace(SPACES, ' ').trim();
  if (line === '') return { kind: 'refused', message: NO_WORDS_REFUSED };
  return { kind: 'line', line };
}
