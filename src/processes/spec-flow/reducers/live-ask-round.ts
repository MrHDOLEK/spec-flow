import { AGENTS_STOP, ASK_ROUND_ENDS, lineText, logLines, REOPENED_STOP, runCountStop } from '../values/index.ts';

export function ownerAnswerStop(text: string): boolean {
  return text.startsWith(REOPENED_STOP) || (text.startsWith(AGENTS_STOP) && !runCountStop(text));
}

export function liveAskRoundOpen(noteText: string | undefined): boolean {
  const texts = logLines(noteText).map(lineText);
  const stop = texts.findLastIndex(ownerAnswerStop);
  return stop >= 0 && !texts.slice(stop + 1).some((text) => ASK_ROUND_ENDS.some((end) => text.startsWith(end)));
}
