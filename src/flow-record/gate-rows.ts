import type { RowResult } from '../processes/spec-flow/values/index.ts';
import { alignTables } from '../lib/markdown-sections/index.ts';
export type { RowResult } from '../processes/spec-flow/values/index.ts';

export type PausedRow = { line: string; command: string };

const PAUSED_CELL = /\|\s*(⏸(?:\\\||[^|])*?)\s*\|\s*$/;
const FINAL_REVIEW_COMMAND = /^⏸\s*final review:\s*(.+)$/;

function commandOf(cell: string, line: string): string {
  return FINAL_REVIEW_COMMAND.exec(cell)?.[1]?.trim() || cell.slice('⏸'.length).trim() || line.trim();
}

export function pausedRows(specText: string): PausedRow[] {
  return specText.split('\n').flatMap((line) => {
    const cell = PAUSED_CELL.exec(line)?.[1];
    return cell === undefined ? [] : [{ line, command: commandOf(cell, line) }];
  });
}

function tableCell(text: string): string {
  return text.replaceAll('|', '\\|');
}

export function withRowResults(specText: string, results: RowResult[]): string {
  const touched = new Set<number>();
  const lines = specText.split('\n').map((line, index) => {
    const found = PAUSED_CELL.test(line) ? results.find((entry) => entry.line === line) : undefined;
    if (!found) return line;
    touched.add(index);
    return line.replace(PAUSED_CELL, `| ${tableCell(found.result)} |`);
  });
  return alignTables(lines.join('\n'), touched);
}
