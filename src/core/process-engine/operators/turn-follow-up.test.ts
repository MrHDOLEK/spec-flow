import { describe, expect, it } from 'vitest';
import type { TurnEnd } from '../values/index.ts';
import { turnFollowUp } from './index.ts';

describe('turn follow-up', () => {
  it('interrupted turn end: an interrupt asks for the words and goes on in the same session', () => {
    const end: TurnEnd = { kind: 'interrupted', session: 'session-7' };

    const followUp = turnFollowUp(end);

    expect(followUp).toEqual({ kind: 'asks-words', session: 'session-7' });
  });

  it.each<[string, TurnEnd]>([
    ['an answer', { kind: 'ended', session: 'session-7', text: 'done' }],
    ['a stop', { kind: 'stopped', session: 'session-7', stop: 'usage-limit' }],
    ['a hang-up', { kind: 'aborted', session: 'session-7', by: 'hang-up' }],
    ['a failure', { kind: 'failed', session: 'session-7', reason: 'broke' }],
  ])('%s ends the step with its turn end', (_case, end) => {
    const followUp = turnFollowUp(end);

    expect(followUp).toEqual({ kind: 'ends', end });
  });
});
