import { describe, expect, it } from 'vitest';
import { recordedTraces, replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { SLICE_SCENARIOS } from './replay-scenarios.fixture.ts';

const RECORDED = recordedTraces();
const WATCHED = ['ParallelSteps'] as const;

describe('replay 13c', () => {
  it.each(SLICE_SCENARIOS)('$name: the replay through ParallelSteps leaves the shadow log empty', async (scenario) => {
    const recorded = RECORDED(scenario);

    const replayed = await replayTrace(scenario, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });
});
