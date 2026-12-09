import { describe, expect, it } from 'vitest';
import { coding } from './index.ts';

describe('coding definition', () => {
  it('keeps its rows in coding_snapshots, the table name that the test stored names holds', () => {
    const table = coding.state?.table;

    expect(table).toBe('coding_snapshots');
  });
});
