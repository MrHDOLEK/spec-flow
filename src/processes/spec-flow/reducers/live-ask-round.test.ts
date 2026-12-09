import { describe, expect, it } from 'vitest';
import { CLARIFY_ANSWERED, CLARIFY_SECTION, LOG_SECTION, REOPENED_STOP, WORK_STARTED, WORK_WRITTEN } from '../values/index.ts';
import { liveAskRoundOpen } from './live-ask-round.ts';

function noteWith(...log: string[]): string {
  return ['# Asked', '', `## ${CLARIFY_SECTION}`, '', '### A1 — keep the store?', '**Answer:** —', '', `## ${LOG_SECTION}`, '', ...log.map((line) => `- 2026-12-05 10:00 — ${line}`), ''].join('\n');
}

const REOPENED = `${REOPENED_STOP}: A1: a finding changes the answer`;

describe('live ask round', () => {
  it('live ask: a reopened stop opens the round', () => {
    expect(liveAskRoundOpen(noteWith(WORK_STARTED, WORK_WRITTEN, REOPENED))).toBe(true);
  });

  it('live ask: the round ends at the answered questions, so a later question in the entry is not live', () => {
    expect(liveAskRoundOpen(noteWith(WORK_STARTED, REOPENED, CLARIFY_ANSWERED))).toBe(false);
  });

  it('live ask: the round ends at the next entry, so a round from an earlier entry does not reach the next one', () => {
    expect(liveAskRoundOpen(noteWith(WORK_STARTED, REOPENED, WORK_STARTED, WORK_WRITTEN))).toBe(false);
  });
});
