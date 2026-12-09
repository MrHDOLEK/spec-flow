import { describe, expect, it } from 'vitest';
import { recordedTraces, replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { REPLAY_SCENARIOS } from './replay-scenarios.fixture.ts';

const RECORDED = recordedTraces();
const WATCHED = ['RoutedSteps', 'DecidedLoop'] as const;

describe('replay 13a', () => {
  it.each(REPLAY_SCENARIOS)('$name: the replay through RoutedSteps and DecidedLoop leaves the shadow log empty', async (scenario) => {
    const recorded = RECORDED(scenario);

    const replayed = await replayTrace(scenario, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });
});
