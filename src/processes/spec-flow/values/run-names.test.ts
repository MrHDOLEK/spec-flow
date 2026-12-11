import { describe, expect, it } from 'vitest';
import { paneTitle, RUN_NAME_LIMIT, runNameOf, runTitle, TITLE_SEPARATOR } from './run-names.ts';

describe('run names', () => {
  it('run names: a name is trimmed at both ends and counted in code points, so 40 emoji pass', () => {
    const emoji = '😀'.repeat(RUN_NAME_LIMIT);

    const checks = [runNameOf('  fix login \t'), runNameOf(emoji)];

    expect(checks).toEqual([{ name: 'fix login' }, { name: emoji }]);
  });

  it('run names: a name of 41 code points is refused as longer than 40 characters', () => {
    const check = runNameOf('x'.repeat(RUN_NAME_LIMIT + 1));

    expect(check).toEqual({ refusal: 'longer than 40 characters' });
  });

  it('run names: words of only spaces are refused as empty', () => {
    const check = runNameOf('   ');

    expect(check).toEqual({ refusal: 'empty' });
  });

  it('run names: a control or a format character is refused', () => {
    const checks = [runNameOf('fix\u0007login'), runNameOf('fix\u200Blogin'), runNameOf('fix\nlogin')];

    expect(checks).toEqual(Array(3).fill({ refusal: 'holds a control or format character' }));
  });

  it('run names: the separator character is refused', () => {
    const check = runNameOf('a · b');

    expect(check).toEqual({ refusal: 'holds ·' });
  });

  it('run names: the run title is the ID with the name, and the pane title puts the role before it', () => {
    const titles = [runTitle('SF-9'), runTitle('SF-9', 'fix login'), paneTitle('developer 2', 'SF-9'), paneTitle('developer 2', 'SF-9', 'fix login')];

    expect({ titles, separator: TITLE_SEPARATOR }).toEqual({
      titles: ['SF-9', 'SF-9 · fix login', 'developer 2 · SF-9', 'developer 2 · SF-9 · fix login'],
      separator: ' · ',
    });
  });
});
