import { runCountStop } from './agent-count.ts';
import { lineText, logLines } from '../../processes/spec-flow/values/index.ts';

const REOPENED_STOP = 'run suspended: reopened';
const AGENTS_STOP = 'run suspended: agents-over-5';
const ROUND_ENDS = ['clarify answered', 'work started'];

export function ownerAnswerStop(text: string): boolean {
  return text.startsWith(REOPENED_STOP) || (text.startsWith(AGENTS_STOP) && !runCountStop(text));
}

export function liveAskRoundOpen(noteText: string | undefined): boolean {
  const texts = logLines(noteText).map(lineText);
  const stop = texts.findLastIndex(ownerAnswerStop);
  return stop >= 0 && !texts.slice(stop + 1).some((text) => ROUND_ENDS.some((end) => text.startsWith(end)));
}
