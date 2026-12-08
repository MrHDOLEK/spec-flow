import { describe, expect, it } from 'vitest';
import type { OperatorFlags } from '../../core/process-engine/values/index.ts';
import { replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { REPLAY_SCENARIOS } from './replay-scenarios.fixture.ts';

const RECORDED: OperatorFlags = { routedSteps: 'legacy', agentTurn: 'legacy', parallelSteps: 'engine', humanGate: 'engine' };
const REPLAYED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'legacy', parallelSteps: 'engine', humanGate: 'engine' };
const WATCHED = ['RoutedSteps', 'DecidedLoop'] as const;

describe('replay 13a', () => {
  it.each(REPLAY_SCENARIOS)('$name: the replay through RoutedSteps and DecidedLoop leaves the shadow log empty', async (scenario) => {
    const recorded = await replayTrace(scenario, RECORDED, WATCHED);

    const replayed = await replayTrace(scenario, REPLAYED, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });
});
