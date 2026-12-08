import { describe, expect, it } from 'vitest';
import { freshSessionPrompt } from '../processes/spec-flow/io/index.ts';

const NOTE = [
  '# Analyst',
  '## Clarify',
  '### Q1',
  '**Answer:** A. "tak" (owner, 2026-12-06)',
  '### Q2',
  '**Answer:** —',
  '## Work',
  '### Entry 1',
  'old entry',
  '### Entry 2',
  'the latest entry',
  '### Hand-off: analyst',
  '',
  'The second hand-off.',
  '## Log',
].join('\n');

describe('fresh session', () => {
  it('hand-off: the fresh session reads the hand-off, the latest entry and the answered questions only', () => {
    const fresh = freshSessionPrompt(NOTE, 'analyst');

    expect({
      handOff: fresh.includes('### Hand-off: analyst\n\nThe second hand-off.'),
      latest: fresh.includes('### Entry 2\nthe latest entry'),
      answered: fresh.includes('### Q1\n**Answer:** A.'),
      older: fresh.includes('old entry'),
      open: fresh.includes('### Q2'),
    }).toEqual({ handOff: true, latest: true, answered: true, older: false, open: false });
  });

  it('hand-off: a fresh session without its hand-off says that none was written', () => {
    const fresh = freshSessionPrompt(NOTE, 'S2');

    expect(fresh).toContain('No hand-off was written.');
  });
});
