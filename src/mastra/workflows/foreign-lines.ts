import type { WrittenLine } from './run-store.ts';

export type NoteLogs = Record<string, string[]>;

export type ForeignLine = { note: string; line: string };


export function countsOf(logs: NoteLogs): Record<string, number> {
  return Object.fromEntries(Object.entries(logs).map(([note, lines]) => [note, lines.length]));
}

export function foreignLines(logs: NoteLogs, checkedCounts: Readonly<Record<string, number>>, written: readonly WrittenLine[]): ForeignLine[] {
  const unclaimed = written.map((entry) => ({ ...entry }));
  const foreign: ForeignLine[] = [];
  for (const [note, lines] of Object.entries(logs)) {
    for (const line of lines.slice(checkedCounts[note] ?? 0)) {
      const index = unclaimed.findIndex((entry) => entry.note === note && entry.line === line);
      if (index >= 0) unclaimed.splice(index, 1);
      else foreign.push({ note, line });
    }
  }
  return foreign;
}

export function foreignMessage(specId: string, foreign: ForeignLine[]): string {
  const named = foreign.map((entry) => `  ${entry.note}: ${entry.line}`).join('\n');
  return `foreign-line: ${foreign.length} line(s) the run did not write in ${specId}:\n${named}\nRead them, then run spec-run resume ${specId} --accept-lines.`;
}

export function acceptedCounts(foreign: ForeignLine[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of foreign) counts[entry.note] = (counts[entry.note] ?? 0) + 1;
  return counts;
}
