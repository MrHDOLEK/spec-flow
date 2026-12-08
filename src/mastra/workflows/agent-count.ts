import { filledLines } from '../../processes/spec-flow/values/index.ts';

const BUILT_BY = /\*\*Built by:\*\*([^·\n]*)/;
const BUILT_BY_COUNT = /\bover (\d+)\b/;
const OWNER_MARK = /\bowner, \d{4}-\d{2}-\d{2}\)/;
const RUN_ANSWER = /agents at once: (\d+)\b.*\(owner, \d{4}-\d{2}-\d{2}\)/;
const RUN_COUNT_STOP = /^run suspended: agents-over-5: \d+ slices at once, and no count in the owner's words$/;

function positive(text: string | undefined): number | undefined {
  const count = Number(text);
  return Number.isInteger(count) && count > 0 ? count : undefined;
}

export function runAnswerLine(count: number, words: string, date: string): string {
  return `agents at once: ${count}. "${words}" (owner, ${date})`;
}

export function slicesWithoutCount(total: number): string {
  return `${total} slices at once, and no count in the owner's words`;
}

export function runCountStop(text: string): boolean {
  return RUN_COUNT_STOP.test(text);
}

export function ownerAgentCount(specText: string, developerNote: string | undefined): number | undefined {
  const answered = filledLines(developerNote, 'Clarify').map((line) => RUN_ANSWER.exec(line)?.[1]).filter((count) => count !== undefined).at(-1);
  if (answered !== undefined) return positive(answered);
  const builtBy = BUILT_BY.exec(specText)?.[1] ?? '';
  if (!OWNER_MARK.test(builtBy) || builtBy.includes('assumed')) return undefined;
  return positive(BUILT_BY_COUNT.exec(builtBy)?.[1]);
}
