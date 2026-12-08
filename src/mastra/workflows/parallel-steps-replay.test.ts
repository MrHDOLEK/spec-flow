import { describe, expect, it } from 'vitest';
import type { OperatorFlags } from '../../core/process-engine/values/index.ts';
import { replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { SLICE_SCENARIOS } from './replay-scenarios.fixture.ts';

const RECORDED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'engine', parallelSteps: 'legacy', humanGate: 'engine' };
const REPLAYED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'engine', parallelSteps: 'engine', humanGate: 'engine' };
const WATCHED = ['ParallelSteps'] as const;

describe('replay 13c', () => {
  it.each(SLICE_SCENARIOS)('$name: the replay through ParallelSteps leaves the shadow log empty', async (scenario) => {
    const recorded = await replayTrace(scenario, RECORDED, WATCHED);

    const replayed = await replayTrace(scenario, REPLAYED, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });
});
