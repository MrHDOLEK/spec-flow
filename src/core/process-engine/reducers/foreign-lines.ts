import type { DocumentLine, DocumentLogs } from '../values/index.ts';

export function lineCountsOf(logs: DocumentLogs): Record<string, number> {
  return Object.fromEntries(Object.entries(logs).map(([document, lines]) => [document, lines.length]));
}

export function foreignLines(logs: DocumentLogs, checkedCounts: Readonly<Record<string, number>>, written: readonly DocumentLine[]): DocumentLine[] {
  const unclaimed = written.map((entry) => ({ ...entry }));
  const foreign: DocumentLine[] = [];
  for (const [document, lines] of Object.entries(logs)) {
    for (const line of lines.slice(checkedCounts[document] ?? 0)) {
      const index = unclaimed.findIndex((entry) => entry.document === document && entry.line === line);
      if (index >= 0) unclaimed.splice(index, 1);
      else foreign.push({ document, line });
    }
  }
  return foreign;
}

export function acceptedCounts(foreign: readonly DocumentLine[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of foreign) counts[entry.document] = (counts[entry.document] ?? 0) + 1;
  return counts;
}
