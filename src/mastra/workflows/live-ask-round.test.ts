import { describe, expect, it } from 'vitest';
import { liveAskRoundOpen } from './live-ask-round.ts';

function note(...log: string[]): string {
  return ['# Architect', '', '## Clarify', '', '### A1 — keep the store?', '**Answer:** —', '', '## Log', '', ...log.map((line) => `- 2026-12-05 10:00 — ${line}`), ''].join('\n');
}

const REOPENED = 'run suspended: reopened: A1: a finding changes the owner answer';

describe('live ask round', () => {
  it('live ask: a reopened stop opens the round', () => {
    expect(liveAskRoundOpen(note('work started', 'work written', REOPENED))).toBe(true);
  });

  it('live ask: the round ends at clarify answered, so a later question in the entry is not live', () => {
    expect(liveAskRoundOpen(note('work started', REOPENED, 'clarify answered'))).toBe(false);
  });

  it('live ask: the round ends at work started, so a round from an earlier entry does not reach the next one', () => {
    expect(liveAskRoundOpen(note('work started', REOPENED, 'work started', 'work written'))).toBe(false);
  });
});
