import { describe, expect, it } from 'vitest';
import { turnStopOf } from './turn-ends.ts';

describe('turn stop', () => {
  it('an abort with a cause outside the list reads as a hang-up', () => {
    const signal = AbortSignal.abort({ kind: 'abort', by: 'timeout' });

    const stop = turnStopOf(signal);

    expect(stop).toEqual({ kind: 'abort', by: 'hang-up' });
  });
});
