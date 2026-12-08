import { describe, expect, it } from 'vitest';
import type { OperatorFlags } from '../../core/process-engine/values/index.ts';
import { ended } from './actor-script.fixture.ts';
import { type ReplayScenario, replayTrace, shadowLog } from './operator-replay.fixture.ts';
import { onceAt, REPLAY_SCENARIOS, SLICE_SCENARIOS } from './replay-scenarios.fixture.ts';

const RECORDED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'legacy', parallelSteps: 'engine', humanGate: 'engine' };
const REPLAYED: OperatorFlags = { routedSteps: 'engine', agentTurn: 'engine', parallelSteps: 'engine', humanGate: 'engine' };
const WATCHED = ['AgentTurn', 'SecondOpinion', 'TaskStep'] as const;
const SLICE_WATCHED = ['AgentTurn'] as const;

const TURN_SCENARIOS: readonly ReplayScenario[] = [
  {
    name: 'a work turn at its context limit hands off to a fresh session',
    script: onceAt('analyst', 'work', async (turn) => {
      await turn.log('work started');
      return { kind: 'ended', sessionId: '', text: '', contextLimit: { kind: 'hand-off', name: 'analyst', written: true, next: 'fresh' } };
    }),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a work turn at its context limit goes on in its session on the owner answer',
    script: onceAt('analyst', 'work', async (turn) => {
      await turn.log('work started');
      return { kind: 'ended', sessionId: '', text: '', contextLimit: { kind: 'hand-off', name: 'analyst', written: false, next: 'ask' } };
    }),
    calls: [{ kind: 'start', last: 'postmortem', answers: [{ key: 'go-on', words: '' }] }],
  },
  {
    name: 'a critic at its context limit restarts',
    script: () => {
      let restarted = false;
      return async (turn) => {
        if (restarted || turn.step.role !== 'critic') return undefined;
        restarted = true;
        return { kind: 'ended', sessionId: '', text: '', contextLimit: { kind: 'restart' } };
      };
    },
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'an interrupted turn asks for words and goes on in its session',
    script: () => {
      let interrupted = false;
      return async (turn) => {
        if (interrupted || turn.step.noteActor !== 'researcher' || turn.step.step !== 'work') return undefined;
        interrupted = true;
        await turn.log('work started');
        return { kind: 'interrupted', sessionId: '', text: 'stopped' };
      };
    },
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a failed work turn fails the spec',
    script: () => async (turn) => (turn.step.noteActor === 'architect' && turn.step.step === 'work' ? { kind: 'failed', sessionId: '', reason: 'the launch broke' } : undefined),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a critic that ends with no findings text still keeps its findings',
    script: () => async (turn) => (turn.step.role === 'critic' ? ended() : undefined),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
];

describe('replay 13b', () => {
  it.each([...REPLAY_SCENARIOS, ...TURN_SCENARIOS])('$name: the replay through AgentTurn, SecondOpinion and TaskStep leaves the shadow log empty', async (scenario) => {
    const recorded = await replayTrace(scenario, RECORDED, WATCHED);

    const replayed = await replayTrace(scenario, REPLAYED, WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });

  it.each(SLICE_SCENARIOS.filter((scenario) => !REPLAY_SCENARIOS.includes(scenario)))('$name: the replay of the slices through AgentTurn leaves the shadow log empty', async (scenario) => {
    const recorded = await replayTrace(scenario, RECORDED, SLICE_WATCHED);

    const replayed = await replayTrace(scenario, REPLAYED, SLICE_WATCHED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });
});
