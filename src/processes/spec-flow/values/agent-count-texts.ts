const RUN_COUNT_STOP = /^run suspended: agents-over-5: \d+ slices at once, and no count in the owner's words$/;

export function runAnswerLine(count: number, words: string, date: string): string {
  return `agents at once: ${count}. "${words}" (owner, ${date})`;
}

export function slicesWithoutCount(total: number): string {
  return `${total} slices at once, and no count in the owner's words`;
}

export function runCountStop(text: string): boolean {
  return RUN_COUNT_STOP.test(text);
}
