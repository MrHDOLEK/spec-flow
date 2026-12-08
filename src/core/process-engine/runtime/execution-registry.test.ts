import { describe, expect, it } from 'vitest';
import { ExecutionRegistry } from './execution-registry.ts';

describe('execution registry', () => {
  it('reserve refuses a host key while an execution is open under it', () => {
    const registry = new ExecutionRegistry<undefined, string>();
    registry.reserve('host-7');
    registry.open('key-1', 'host-7', () => 'execution');

    const again = registry.reserve('host-7');

    expect(again).toBe(false);
  });
});
