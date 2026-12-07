import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alignTables, markdownTable } from '../lib/markdown-sections/index.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';

const markdownlint = (process.env.PATH ?? '')
  .split(':')
  .map((folder) => join(folder, 'markdownlint-cli2'))
  .find((path) => existsSync(path));

function lint(text: string): { code: number; out: string } {
  const box = mkdtempSync(join(tmpdir(), 'spec-run-markdown-table-'));
  try {
    writeFileSync(join(box, '.markdownlint-cli2.yaml'), 'config:\n  default: false\n  MD060:\n    style: aligned\n');
    writeFileSync(join(box, 'table.md'), text);
    try {
      execFileSync(markdownlint ?? 'markdownlint-cli2', ['table.md'], { cwd: box, stdio: 'pipe' });
      return { code: 0, out: '' };
    } catch (error) {
      const failed = error as { status: number; stdout: Buffer; stderr: Buffer };
      return { code: failed.status, out: `${failed.stdout}${failed.stderr}` };
    }
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
}

describe('markdown table', { timeout: PROCESS_TEST_MS }, () => {
  it('markdown table: pads every column to its widest cell, three dashes at least', () => {
    expect(markdownTable(['#', 'Behaviour'], [['G1', 'prints'], ['G10', 'a longer behaviour']])).toBe(
      [
        '| #   | Behaviour          |',
        '| --- | ------------------ |',
        '| G1  | prints             |',
        '| G10 | a longer behaviour |',
      ].join('\n'),
    );
  });

  it('markdown table: counts an emoji as two columns, as MD060 does', () => {
    expect(markdownTable(['Result', 'Row'], [['✅ ran', 'G1'], ['x', 'G2']])).toBe(
      ['| Result | Row |', '| ------ | --- |', '| ✅ ran | G1  |', '| x      | G2  |'].join('\n'),
    );
  });

  it('markdown table: escapes a pipe inside a cell', () => {
    expect(markdownTable(['Command'], [['a | b']])).toBe(['| Command |', '| ------- |', '| a \\| b  |'].join('\n'));
  });

  it('markdown table: aligns each table of a document, keeps the alignment colons, and leaves code fences alone', () => {
    const document = [
      '# Title',
      '',
      '|a|b|',
      '|:-|-:|',
      '|longer cell|`x \\| y`|',
      '',
      '```markdown',
      '|a|b|',
      '|-|-|',
      '```',
      '',
      'text | with a pipe',
    ].join('\n');
    expect(alignTables(document)).toBe(
      [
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
      ].join('\n'),
    );
  });

  it('markdown table: keeps the indentation of a table inside a list item', () => {
    expect(alignTables(['- item', '', '  |a|b|', '  |-|-|', '  |1|22|'].join('\n'))).toBe(
      ['- item', '', '  | a   | b   |', '  | --- | --- |', '  | 1   | 22  |'].join('\n'),
    );
  });

  it('markdown table: an aligned document stays the same', () => {
    const aligned = alignTables('|a|b|\n|-|-|\n|✅|❌ no|\n');
    expect(alignTables(aligned)).toBe(aligned);
  });

  it.skipIf(markdownlint === undefined)(
    'markdown table: a written table passes markdownlint MD060 aligned, in the Nix shell',
    () => {
      const table = markdownTable(
        ['#', 'Behaviour', 'Result'],
        [
          ['G1', 'prints the date', '✅ 2026-12-05'],
          ['G2', 'pays', '⏭ not run — too costly'],
          ['G3', 'a | b', '❌ red'],
        ],
      );
      expect(table.split('\n')).toHaveLength(5);
      expect(lint(`# Table\n\n${table}\n`)).toEqual({ code: 0, out: '' });
      expect(lint('# Table\n\n|a|b|\n|-|-|\n|longer|x|\n').code).toBe(1);
    },
  );
});
