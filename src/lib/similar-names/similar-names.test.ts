import { describe, expect, it } from 'vitest';
import { nearestName } from './index.ts';

describe('similar-names isolation', () => {
  it('names the name with the fewest edits away from the word', () => {
    const names = ['stop', 'status', 'start', 'sort'];

    const nearest = nearestName('strat', names);

    expect(nearest).toBe('start');
  });

  it('allows as many edits as a third of the letters of a long word', () => {
    const word = 'synchronised';

    const found = [nearestName(word, ['sinkronised']), nearestName(word, ['sinkronisxx'])];

    expect(found).toEqual(['sinkronised', undefined]);
  });

  it('gives no name that needs as many edits as the word has letters', () => {
    const word = 'ab';

    const found = [nearestName(word, ['xy']), nearestName(word, ['xb'])];

    expect(found).toEqual([undefined, 'xb']);
  });
});
