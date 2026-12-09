import { keptSliceLine, PLAN_SECTION_HEADING } from '../values/index.ts';

export type PlannedSlice = { name: string; title: string };

export type SliceBack = { slice: string; what: string };

export type KeptSlice = { slice: string; path: string; why: string };

export type SliceCleanup = { removed: string[]; kept: KeptSlice[] };

const SLICE_HEADING = /^\*\*(S\d+)\b([^*]*)\*\*/;
const SLICE_BACK = /^slice back: (S\d+): (.+)$/;
const NEXT_SECTION = /^## /;

export const MAX_SLICES_AT_ONCE = 5;

export function keptSliceLines(cleanup: SliceCleanup): string[] {
  return cleanup.kept.map((kept) => keptSliceLine(kept.slice, kept.path, kept.why));
}

export function planSlices(specText: string): PlannedSlice[] {
  const lines = specText.split('\n');
  const start = lines.indexOf(PLAN_SECTION_HEADING);
  if (start < 0) return [];
  const slices: PlannedSlice[] = [];
  for (const line of lines.slice(start + 1)) {
    if (NEXT_SECTION.test(line)) break;
    const match = SLICE_HEADING.exec(line);
    if (match?.[1]) slices.push({ name: match[1], title: (match[2] ?? '').replace(/^,\s*/, '').trim() });
  }
  return slices;
}

export function slicesBack(text: string): SliceBack[] {
  return text
    .split('\n')
    .map((line) => SLICE_BACK.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ slice: match[1] ?? '', what: match[2] ?? '' }));
}
