import type { DocumentLine } from '../../../core/process-engine/values/index.ts';

export function foreignMessage(specId: string, foreign: readonly DocumentLine[]): string {
  const named = foreign.map((entry) => `  ${entry.document}: ${entry.line}`).join('\n');
  return `foreign-line: ${foreign.length} line(s) the run did not write in ${specId}:\n${named}\nRead them, then run spec-run resume ${specId} --accept-lines.`;
}
