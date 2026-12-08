import { describe, expect, it } from 'vitest';
import { headingBlocks } from './index.ts';

describe('headingBlocks isolation', () => {
  it('starts a block at each matching heading and drops the blank blocks', () => {
    const lines = ['', '### one', 'a', '### two', 'b', '', 'c'];

    const blocks = headingBlocks(lines, /^### /);

    expect(blocks).toEqual([['### one', 'a'], ['### two', 'b', '', 'c']]);
  });
});
