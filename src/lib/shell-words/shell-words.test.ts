import { describe, expect, it } from 'vitest';
import { readShell, type ShellList } from './index.ts';

function wordTexts(list: ShellList | undefined): string[][] {
  return list?.segments.map((segment) => segment.words.map((word) => word.text)) ?? [];
}

describe('shell-words isolation', () => {
  it('splits a command list into segments at each separator, and keeps redirections out of the words', () => {
    const command = 'cd /tmp && ls -l | sort > out.txt 2>&1; echo done';

    const list = readShell(command);

    expect(wordTexts(list)).toEqual([['cd', '/tmp'], ['ls', '-l'], ['sort'], ['echo', 'done']]);
    expect(list?.segments[2]?.redirects.map((redirect) => [redirect.op, redirect.target?.text])).toEqual([
      ['>', 'out.txt'],
      ['>&', '&1'],
    ]);
  });

  it("reads ANSI-C quoting $'…' with its escapes, $\"…\" as a double quote, and keeps the raw word", () => {
    const command = "printf $'a\\tb\\n\\x41\\101\\u00e9\\\\\\'' $\"x $y\"";

    const list = readShell(command);

    expect(wordTexts(list)).toEqual([['printf', "a\tb\nAAé\\'", 'x $y']]);
    expect(list?.segments[0]?.words[2]?.raw).toBe('$"x $y"');
  });

  it('reads a command substitution as a nested list in place of its text', () => {
    const command = 'echo $(git rev-parse HEAD) `date -u`';

    const words = readShell(command)?.segments[0]?.words ?? [];

    expect(words.map((word) => word.text)).toEqual(['echo', '$(…)', '$(…)']);
    expect(words.flatMap((word) => word.substitutions.map(wordTexts))).toEqual([[['git', 'rev-parse', 'HEAD']], [['date', '-u']]]);
  });

  it('marks a word that expands a variable, and not one that quotes it', () => {
    const command = 'echo $HOME "$PWD" \'$HOME\'';

    const words = readShell(command)?.segments[0]?.words ?? [];

    expect(words.map((word) => word.expands === true)).toEqual([false, true, true, false]);
  });

  it('reads an unquoted here-document with its substitutions, and a quoted one as plain text', () => {
    const command = "cat <<EOF\nhi $(whoami)\nEOF\ncat <<'EOF'\nhi $(whoami)\nEOF";

    const heredocs = readShell(command)?.segments.flatMap((segment) => segment.heredocs) ?? [];

    expect(heredocs.map((heredoc) => [heredoc.text, heredoc.expands, heredoc.substitutions.map(wordTexts)])).toEqual([
      ['hi $(whoami)', true, [[['whoami']]]],
      ['hi $(whoami)', false, []],
    ]);
  });

  it('gives nothing for a command that is not finished', () => {
    const commands = ['echo "open', "echo 'open", "git $'push", 'echo $(ls', 'echo `ls', 'cat <<EOF\nbody', 'ls >', 'echo \\'];

    const lists = commands.map(readShell);

    expect(lists).toEqual(commands.map(() => undefined));
  });
});
