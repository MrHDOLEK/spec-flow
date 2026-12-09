export type { KeptSlice, PlannedSlice, SliceCleanup } from './developer-slices.ts';
export { keptSliceLines, MAX_SLICES_AT_ONCE, planSlices, slicesBack } from './developer-slices.ts';
export { liveAskRoundOpen } from './live-ask-round.ts';
export { feedbackFirstLine } from './note-feedback.ts';
export { actionTicks } from './postmortem-ticks.ts';
export { undeliveredWords, withoutTold } from './undelivered-words.ts';
export { clarifyAfterCritic, criticLevel, dueBoundaryCritics, feedbackAfterBoundaryCritics, findingsSettled, hasLine, reentryWaiting, sinceLastEntry } from './step-loop-notes.ts';
