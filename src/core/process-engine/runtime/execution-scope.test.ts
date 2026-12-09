import { describe, expect, it } from 'vitest';
import { ExecutionScope } from './execution-scope.ts';

describe('execution scope', () => {
  it('the claim is the first resource, so its release comes last, after the final save and every other resource', async () => {
    const closed: string[] = [];
    const scope = await ExecutionScope.claimed({ release: () => void closed.push('claim released') }, { saves: 0 }, async () => void closed.push('saved'));
    await scope.open(
      () => 'view',
      (view) => void closed.push(`${view} detached`),
    );

    await scope.save();
    await scope.close();

    expect(closed).toEqual(['saved', 'view detached', 'claim released']);
  });
});
