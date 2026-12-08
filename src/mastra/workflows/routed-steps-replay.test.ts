import { describe, expect, it } from 'vitest';
import type { OperatorFlags } from '../../core/process-engine/values/index.ts';
import { ended, type Script } from './actor-script.fixture.ts';
import type { FakeFlowRecord } from './flow-record.fixture.ts';
import { type ReplayScenario, replayTrace, shadowLog } from './operator-replay.fixture.ts';

const RECORDED: OperatorFlags = { routedSteps: 'legacy' };
const REPLAYED: OperatorFlags = { routedSteps: 'engine' };

const STORE_QUESTION = { id: 'A1', options: [{ key: 'keep', label: 'keep the store' }, { key: 'drop', label: 'drop the store' }], recommended: 'keep' };

const TWO_SLICES = ['**S1, the parser**', '', '- [ ] 1. parse', '', '**S2, the printer**', '', '- [ ] 2. print'].join('\n');

function onceAt(actor: string, step: string, act: Script): () => Script {
  return () => {
    let done = false;
    return async (turn) => {
      if (done || turn.step.noteActor !== actor || turn.step.role !== 'actor' || turn.step.step !== step) return undefined;
      done = true;
      return act(turn);
    };
  };
}

function feedbackAt(actor: string, feedback: string): () => Script {
  return onceAt(actor, 'settle', async (turn) => {
    await turn.log('critique settled');
    await turn.feedback(feedback);
    await turn.log('feedback written');
    return ended();
  });
}

async function finishedAnalyst(record: FakeFlowRecord): Promise<void> {
  await record.openNote('analyst', 'hard', 'Analyst — why');
  await record.noteLog('analyst', 'work written');
  await record.noteLog('analyst', 'feedback written');
}

async function developerNote(record: FakeFlowRecord): Promise<void> {
  await record.openNote('developer', 'balanced', 'Developer');
}

const SCENARIOS: readonly ReplayScenario[] = [
  { name: 'a spec runs from the analyst to the post-mortem', calls: [{ kind: 'start', last: 'postmortem' }] },
  {
    name: 'a bound at the architect continues, and a resume runs to the post-mortem',
    calls: [
      { kind: 'start', last: 'architect' },
      { kind: 'resume', last: 'postmortem' },
    ],
  },
  {
    name: 'a continue spec enters at the researcher',
    spec: { step: 'researcher', status: 'todo' },
    notes: finishedAnalyst,
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  { name: 'a fix spec enters at the developer', spec: { step: 'developer', status: 'doing' }, calls: [{ kind: 'start', last: 'postmortem' }] },
  {
    name: 'a boundary move starts the boundary critics',
    script: feedbackAt('architect', 'architect feedback\nboundary moved: the store leaves the engine'),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  { name: 'a question spec closes after the analyst', script: feedbackAt('analyst', 'question answered: it is 42'), calls: [{ kind: 'start', last: 'postmortem' }] },
  { name: 'not a fix sends the spec back to the architect', script: feedbackAt('developer', 'not a fix: the design is wrong'), calls: [{ kind: 'start', last: 'postmortem' }] },
  {
    name: 'a turn with no progress twice fails the spec',
    script: () => async (turn) => (turn.step.noteActor === 'researcher' && turn.step.step === 'work' ? ended() : undefined),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a failed critic fails the spec',
    script: () => async (turn) => (turn.step.noteActor === 'architect' && turn.step.role === 'critic' ? { kind: 'failed', sessionId: '', reason: 'the critic broke' } : undefined),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a stop in a settle suspends, and the resume settles with no new critic',
    script: onceAt('analyst', 'settle', async (turn) => {
      await turn.stop({ stop: 'usage-limit', detail: 'at 12:00' });
      return ended();
    }),
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem' },
    ],
  },
  {
    name: 'the loop limit stops the spec, and an accept at the resume goes on',
    script: () => async (turn) => {
      if (turn.step.noteActor !== 'analyst') return undefined;
      if (turn.step.role === 'critic') return ended('finding');
      if (turn.step.step !== 'settle') return undefined;
      await turn.log('not settled');
      return ended();
    },
    calls: [
      { kind: 'start', last: 'postmortem', answers: [{ key: 'stop', words: '' }] },
      { kind: 'resume', last: 'researcher', answers: [{ key: 'accept', words: 'good enough' }] },
    ],
  },
  {
    name: 'a foreign line stops the spec, and the accepted resume goes on',
    script: onceAt('researcher', 'work', async (turn) => {
      await turn.log('work started');
      await turn.log('work written');
      await turn.record.outsideLog('analyst', 'the owner wrote this');
      return ended();
    }),
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem', acceptLines: true },
    ],
  },
  {
    name: 'two slices run and join',
    spec: { step: 'developer', status: 'doing' },
    plan: TWO_SLICES,
    notes: developerNote,
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a stalled slice suspends, and the resume restarts it',
    spec: { step: 'developer', status: 'doing' },
    plan: TWO_SLICES,
    notes: developerNote,
    script: () => {
      let stalled = false;
      return async (turn) => {
        if (stalled || turn.step.owner !== 'S2') return undefined;
        stalled = true;
        await turn.stop({ stop: 'stalled', detail: 'no output for 30 minutes' });
        return ended();
      };
    },
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem' },
    ],
  },
  {
    name: 'a critic asks the owner, who is away, and the answered resume goes on',
    script: () => {
      let asked = false;
      return async (turn) => {
        if (asked || turn.step.noteActor !== 'analyst' || turn.step.role !== 'critic') return undefined;
        asked = true;
        await turn.record.setSection('analyst', 'Clarify', '### A1 — keep the store?\n**Answer:** —');
        await turn.ask([STORE_QUESTION]);
        return ended('finding: the owner is away');
      };
    },
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem', answers: [{ key: 'keep', words: 'keep it' }] },
    ],
  },
  { name: 'auto until the architect turns agent answers on and off', autonomy: 'auto-until-architect', calls: [{ kind: 'start', last: 'postmortem' }] },
  {
    name: 'with auto, the final review stops at qa, and the accepted resume closes',
    auto: true,
    script: () => async (turn) => {
      if (turn.step.noteActor !== 'qa' || turn.step.step !== 'final-review') return undefined;
      await turn.stop({ stop: 'final-review', detail: 'final review: waiting on the owner' });
      return ended();
    },
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem', answers: [{ key: 'accept', words: 'yes' }] },
    ],
  },
];

describe('replay 13a', () => {
  it.each(SCENARIOS)('$name: the replay through RoutedSteps and DecidedLoop leaves the shadow log empty', async (scenario) => {
    const recorded = await replayTrace(scenario, RECORDED);

    const replayed = await replayTrace(scenario, REPLAYED);

    expect(shadowLog(recorded, replayed)).toEqual([]);
  });
});
