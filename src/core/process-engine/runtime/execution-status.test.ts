import { describe, expect, it } from 'vitest';
import type { StatusFields } from '../reducers/index.ts';
import { ExecutionStatus } from './execution-status.ts';

type Row = StatusFields & { readonly key: string };

const OWN_PID = 10;
const DEAD_PID = 20;

function statusOver(rows: readonly Row[]): ExecutionStatus<Row> {
  return new ExecutionStatus({
    rows: { every: async () => rows },
    keyOf: (row) => row.key,
    fields: (row) => row,
    facts: { ownPid: OWN_PID, claimed: () => false, alive: () => false },
  });
}

describe('execution status', () => {
  it('lists the keys whose latest row is not over, a running row with a gone process included', async () => {
    const status = statusOver([
      { key: 'A-1', id: 'a1', status: 'success', pid: OWN_PID },
      { key: 'A-1', id: 'a2', status: 'suspended', pid: OWN_PID },
      { key: 'B-1', id: 'b1', status: 'suspended', pid: OWN_PID },
      { key: 'B-1', id: 'b2', status: 'ended', pid: OWN_PID },
      { key: 'C-1', id: 'c1', status: 'running', pid: DEAD_PID },
      { key: 'D-1', id: 'd1', status: 'success', pid: OWN_PID },
    ]);

    const live = await status.live();

    expect(live).toEqual(['A-1', 'C-1']);
  });
});
