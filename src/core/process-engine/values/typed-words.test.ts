import { describe, expect, it } from 'vitest';
import { checkWords } from './typed-words.ts';

describe('typed words', () => {
  it('join the lines and spaces of free text into one line', () => {
    const words = 'one\ntwo\r\n  three';

    const checked = checkWords(words);

    expect(checked).toEqual({ kind: 'line', line: 'one two three' });
  });

  it('refuse a backslash before n or t', () => {
    const typed = ['a \\n b', 'tab \\t here'];

    const kinds = typed.map((words) => checkWords(words).kind);

    expect(kinds).toEqual(['refused', 'refused']);
  });
});
