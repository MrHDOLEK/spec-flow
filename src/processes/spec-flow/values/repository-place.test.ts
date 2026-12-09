import { describe, expect, it } from 'vitest';
import { isDefaultBranch } from './repository-place.ts';

describe('repository place', () => {
  it('main, master and the remote default are default branches, and any other branch is not', () => {
    const branches = ['main', 'master', 'trunk', 'SF-1', 'feature/main'];

    const defaults = branches.map((branch) => isDefaultBranch(branch, 'trunk'));

    expect(defaults).toEqual([true, true, true, false, false]);
  });
});
