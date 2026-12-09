import { CLARIFY_SECTION, filledLines } from '../values/index.ts';

const BUILT_BY = /\*\*Built by:\*\*([^·\n]*)/;
const BUILT_BY_COUNT = /\bover (\d+)\b/;
const OWNER_MARK = /\bowner, \d{4}-\d{2}-\d{2}\)/;
const RUN_ANSWER = /agents at once: (\d+)\b.*\(owner, \d{4}-\d{2}-\d{2}\)/;
const ASSUMED = /assumed/;

function positive(text: string | undefined): number | undefined {
  const count = Number(text);
  return Number.isInteger(count) && count > 0 ? count : undefined;
}

export function ownerAgentCount(specText: string, developerNote: string | undefined): number | undefined {
  const answered = filledLines(developerNote, CLARIFY_SECTION).map((line) => RUN_ANSWER.exec(line)?.[1]).filter((count) => count !== undefined).at(-1);
  if (answered !== undefined) return positive(answered);
  const builtBy = BUILT_BY.exec(specText)?.[1] ?? '';
  if (!OWNER_MARK.test(builtBy) || ASSUMED.test(builtBy)) return undefined;
  return positive(BUILT_BY_COUNT.exec(builtBy)?.[1]);
}
