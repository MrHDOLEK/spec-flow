import { describe, expect, it } from 'vitest';
import { resumedTurn } from './resumed-turn.ts';

type MarkedTurn = { readonly prompt: string; readonly resumeSession?: string; readonly contextStart?: string };

const TURN: MarkedTurn = { prompt: 'first words', contextStart: 'fresh' };

describe('resumed turn', () => {
  it('a turn with a session resumes that session with the new prompt and keeps its other fields', () => {
    const resumed = resumedTurn(TURN, 'session-9', 'go on');

    expect(resumed).toEqual({ prompt: 'go on', resumeSession: 'session-9', contextStart: 'fresh' });
  });

  it('a turn without a session adds the new prompt to its own prompt', () => {
    const resumed = resumedTurn(TURN, '', 'go on');

    expect(resumed).toEqual({ prompt: 'first words\n\ngo on', contextStart: 'fresh' });
  });
});
