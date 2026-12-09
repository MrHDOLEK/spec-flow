import { describe, expect, it } from 'vitest';
import { escapeRegex } from './index.ts';

describe('regex-literal isolation', () => {
  it('a pattern of the escaped text matches that text and no other', () => {
    const text = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o';
    const pattern = new RegExp(`^${escapeRegex(text)}$`);

    const matches = [text, text.replace('.', 'X'), `${text.split('|')[0]} and more`].map((candidate) => pattern.test(candidate));

    expect(matches).toEqual([true, false, false]);
  });
});
