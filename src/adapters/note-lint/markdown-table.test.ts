import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { markdownTable } from '../../lib/markdown-sections/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';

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
