import { describe, expect, it } from 'vitest';
import { sameStart } from './start-instant.ts';

const RECORDED = 1_796_000_000;

describe('start instant', () => {
  it('start instant: two reads one second apart are the same start', () => {
    expect(sameStart(RECORDED, RECORDED + 1)).toBe(true);
  });

  it('start instant: a start sixty seconds later is another start', () => {
    expect(sameStart(RECORDED, RECORDED + 60)).toBe(false);
  });
});
