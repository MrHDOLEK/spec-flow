import { describe, expect, it } from 'vitest';
import type { OperatorFlags } from '../../core/process-engine/values/index.ts';
import { replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { GATE_SCENARIOS, PERMISSION_AT_SECOND_RESUME } from './replay-scenarios.fixture.ts';

const RECORDED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'engine', parallelSteps: 'engine', humanGate: 'legacy' };
const REPLAYED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'engine', parallelSteps: 'engine', humanGate: 'engine' };
const WATCHED = ['HumanGate'] as const;
const ALLOWED_IN_WAITING_SESSION = '"prompt":"The owner allowed the call you asked for. Make the same call again.","resumeSession":"<session 1>"';

describe('replay 13d', () => {
  it.each(GATE_SCENARIOS)('$name: the replay through HumanGate leaves the shadow log empty', async (scenario) => {
    const recorded = await replayTrace(scenario, RECORDED, WATCHED);

    const replayed = await replayTrace(scenario, REPLAYED, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });

  it.each([
    { path: 'legacy', flags: RECORDED },
    { path: 'engine', flags: REPLAYED },
  ])('$path: a permission answered at the second resume reaches the waiting session', async ({ flags }) => {
    const trace = await replayTrace(PERMISSION_AT_SECOND_RESUME, flags, []);

    expect(trace.lines.launches.filter((line) => line.includes(ALLOWED_IN_WAITING_SESSION))).toHaveLength(1);
  });
});
