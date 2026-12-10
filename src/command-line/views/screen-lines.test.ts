import { describe, expect, it } from 'vitest';
import stringWidth from 'string-width';
import { printsWhole, screenLines } from './screen-lines.ts';

const LONG = 'config: ok: the user configuration file /home/owner/.config/spec-run/config.yaml passes every check of the schema';

describe('screen lines', () => {
  it('screen lines: a line wider than the screen breaks at a word, and each row fits the screen', () => {
    const rows = screenLines(LONG, 40);

    expect(rows.join(' ')).toBe(LONG);
    expect(rows.every((row) => stringWidth(row) <= 40)).toBe(true);
    expect(rows[0]).toBe('config: ok: the user configuration file');
  });

  it('screen lines: a word wider than the screen breaks inside the word, a wide character counting 2 columns', () => {
    const word = `${'x'.repeat(38)}界界`;

    const rows = screenLines(word, 40);

    expect(rows).toEqual([`${'x'.repeat(38)}界`, '界']);
  });

  it('screen lines: a line that fits and the rows of a text stay as they are, and an indented line keeps its indent on each row', () => {
    const text = 'runner: claude-code\naccount: default';

    const [kept, indented] = [screenLines(text, 40), screenLines(`  ${LONG}`, 40)];

    expect(kept).toEqual(['runner: claude-code', 'account: default']);
    expect(indented.every((row) => row.startsWith('  ') && !row.startsWith('   ') && stringWidth(row) <= 40)).toBe(true);
  });

  it('screen lines: completion and a --json call print whole, every other command wraps on a terminal', () => {
    const calls = [['completion', 'zsh'], ['access', 'qa', '--json'], ['access', 'qa'], ['config', 'check'], []];

    const whole = calls.map((argv) => printsWhole(argv));

    expect(whole).toEqual([true, true, false, false, false]);
  });
});
