import { describe, expect, it } from 'vitest';
import { evolve } from './evolve.ts';

type Sample = { readonly holders: Readonly<Record<string, { readonly id: string; readonly done?: boolean }>>; readonly lines: readonly { readonly text: string }[] };

const SAMPLE: Sample = { holders: { a: { id: 'one' } }, lines: [{ text: 'x' }, { text: 'y' }, { text: 'x' }] };

describe('evolve', () => {
  it('a change of a missing entry leaves the entries as they are', () => {
    const after = evolve(SAMPLE, { kind: 'entry-changed', field: 'holders', key: 'b', changes: { done: true } });

    expect(after.holders).toEqual({ a: { id: 'one' } });
  });

  it('a removed element drops the first equal element only', () => {
    const after = evolve(SAMPLE, { kind: 'element-removed', field: 'lines', element: { text: 'x' } });

    expect(after.lines).toEqual([{ text: 'y' }, { text: 'x' }]);
  });
});
