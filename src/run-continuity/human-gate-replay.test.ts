import { describe, expect, it } from 'vitest';
import { recordedTraces, replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { GATE_SCENARIOS, PERMISSION_AT_SECOND_RESUME } from './replay-scenarios.fixture.ts';

const RECORDED = recordedTraces();
const WATCHED = ['HumanGate'] as const;
const ALLOWED_IN_WAITING_SESSION = '"prompt":"The owner allowed the call you asked for. Make the same call again.","resumeSession":"<session 1>"';

describe('replay 13d', () => {
  it.each(GATE_SCENARIOS)('$name: the replay through HumanGate leaves the shadow log empty', async (scenario) => {
    const recorded = RECORDED(scenario);

    const replayed = await replayTrace(scenario, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });

  it('a permission answered at the second resume reaches the waiting session', async () => {
    const trace = await replayTrace(PERMISSION_AT_SECOND_RESUME, []);

    expect(trace.lines.launches.filter((line) => line.includes(ALLOWED_IN_WAITING_SESSION))).toHaveLength(1);
  });
});
