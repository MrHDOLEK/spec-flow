import { describe, expect, it } from 'vitest';
import { alignTables, markdownTable } from './index.ts';

describe('markdown-sections isolation', () => {
  it('pads every column to its widest cell, three dashes at least', () => {
    const rows = [
      ['G1', 'prints'],
      ['G10', 'a longer behaviour'],
    ];

    const table = markdownTable(['#', 'Behaviour'], rows);

    expect(table.split('\n')).toEqual([
      '| #   | Behaviour          |',
      '| --- | ------------------ |',
      '| G1  | prints             |',
      '| G10 | a longer behaviour |',
    ]);
  });

  it('counts an emoji as two columns, as MD060 does', () => {
    const rows = [
      ['✅ ran', 'G1'],
      ['x', 'G2'],
    ];

    const table = markdownTable(['Result', 'Row'], rows);

    expect(table.split('\n')).toEqual(['| Result | Row |', '| ------ | --- |', '| ✅ ran | G1  |', '| x      | G2  |']);
  });

  it('escapes a pipe inside a cell', () => {
    const rows = [['a | b']];

    const table = markdownTable(['Command'], rows);

    expect(table.split('\n')).toEqual(['| Command |', '| ------- |', '| a \\| b  |']);
  });

  it('aligns each table of a text, keeps the alignment colons, and leaves code fences alone', () => {
    const markdown = ['# Title', '', '|a|b|', '|:-|-:|', '|longer cell|`x \\| y`|', '', '```markdown', '|a|b|', '|-|-|', '```', '', 'text | with a pipe'];

    const aligned = alignTables(markdown.join('\n'));

    expect(aligned.split('\n')).toEqual([
      '# Title',
      '',
      '| a           |        b |',
      '| :---------- | -------: |',
      '| longer cell | `x \\| y` |',
      '',
      '```markdown',
      '|a|b|',
      '|-|-|',
      '```',
      '',
      'text | with a pipe',
    ]);
  });

  it('keeps the indentation of a table inside a list item', () => {
    const markdown = ['- item', '', '  |a|b|', '  |-|-|', '  |1|22|'];

    const aligned = alignTables(markdown.join('\n'));

    expect(aligned.split('\n')).toEqual(['- item', '', '  | a   | b   |', '  | --- | --- |', '  | 1   | 22  |']);
  });

  it('leaves an aligned text as it is', () => {
    const aligned = alignTables('|a|b|\n|-|-|\n|✅|❌ no|\n');

    const again = alignTables(aligned);

    expect(again).toBe(aligned);
  });
});
