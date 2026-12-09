import { describe, expect, it } from 'vitest';
import { executionHolds, executionStatusOf, shownStatusOf, type StatusFacts } from './index.ts';

const OWN_PID = 100;
const OTHER_PID = 200;
const NO_PID = 0;
const ROW_ID = 'a-1';

function factsOf(claimed: boolean, alivePids: readonly number[]): StatusFacts {
  return {
    ownPid: OWN_PID,
    claimed: (id) => claimed && id === ROW_ID,
    alive: (pid) => alivePids.includes(pid),
  };
}

describe('execution status', () => {
  it.each(['suspended', 'success', 'failed', 'interrupted', 'ended'] as const)('a stored %s status stands, whatever the facts say', (status) => {
    const stored = { id: ROW_ID, status, pid: OTHER_PID };

    const read = executionStatusOf(stored, factsOf(false, []));

    expect(read).toBe(status);
  });

  it.each([
    { claim: 'open', claimed: true, alive: [], expected: 'running' },
    { claim: 'gone', claimed: false, alive: [OWN_PID], expected: 'interrupted' },
  ] as const)('a running execution of this process with its claim $claim reads $expected, whatever its pid says', ({ claimed, alive, expected }) => {
    const stored = { id: ROW_ID, status: 'running', pid: OWN_PID } as const;

    const read = executionStatusOf(stored, factsOf(claimed, alive));

    expect(read).toBe(expected);
  });

  it.each([
    { pid: OTHER_PID, state: 'alive', claimed: false, expected: 'running' },
    { pid: OTHER_PID, state: 'dead', claimed: true, expected: 'interrupted' },
    { pid: NO_PID, state: 'dead', claimed: true, expected: 'interrupted' },
  ] as const)('a running execution of another process with pid $pid $state reads $expected, whatever the claims say', ({ pid, state, claimed, expected }) => {
    const stored = { id: ROW_ID, status: 'running', pid } as const;

    const read = executionStatusOf(stored, factsOf(claimed, state === 'alive' ? [OWN_PID, pid] : [OWN_PID]));

    expect(read).toBe(expected);
  });
});

describe('execution holds', () => {
  it.each([
    { status: 'success', expected: false },
    { status: 'ended', expected: false },
    { status: 'suspended', expected: true },
    { status: 'failed', expected: true },
    { status: 'running', expected: true },
  ] as const)('an execution read as $status holds its key: $expected', ({ status, expected }) => {
    const stored = { id: ROW_ID, status, pid: OTHER_PID };

    const holds = executionHolds(stored, factsOf(false, [OTHER_PID]));

    expect(holds).toBe(expected);
  });
});

describe('shown status', () => {
  it.each([
    { pid: OWN_PID, alive: [], expected: 'running' },
    { pid: OTHER_PID, alive: [OTHER_PID], expected: 'running' },
    { pid: OTHER_PID, alive: [], expected: 'interrupted' },
  ] as const)('a running execution of pid $pid with live pids $alive shows $expected', ({ pid, alive, expected }) => {
    const stored = { id: ROW_ID, status: 'running', pid } as const;

    const shown = shownStatusOf(stored, factsOf(false, alive));

    expect(shown).toBe(expected);
  });

  it('a stored status other than running shows as stored', () => {
    const stored = { id: ROW_ID, status: 'suspended', pid: OTHER_PID } as const;

    const shown = shownStatusOf(stored, factsOf(false, []));

    expect(shown).toBe('suspended');
  });
});
