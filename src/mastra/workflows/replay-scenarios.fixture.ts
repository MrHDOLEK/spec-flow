import { ended, type Script } from './actor-script.fixture.ts';
import type { FakeFlowRecord } from './flow-record.fixture.ts';
import type { ReplayScenario } from './operator-replay.fixture.ts';

const STORE_QUESTION = { id: 'A1', options: [{ key: 'keep', label: 'keep the store' }, { key: 'drop', label: 'drop the store' }], recommended: 'keep' };

const TWO_SLICES = ['**S1, the parser**', '', '- [ ] 1. parse', '', '**S2, the printer**', '', '- [ ] 2. print'].join('\n');

export function onceAt(actor: string, step: string, act: Script): () => Script {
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

function slicePlan(count: number, builtBy = ''): string {
  const slices = Array.from({ length: count }, (_, index) => `**S${index + 1}, part ${index + 1}**\n\n- [ ] ${index + 1}. build part ${index + 1}`);
  return [...(builtBy === '' ? [] : [builtBy, '']), ...slices].join('\n\n');
}

function onceFor(owner: string, act: Script): () => Script {
  return () => {
    let done = false;
    return async (turn) => {
      if (done || turn.step.owner !== owner) return undefined;
      done = true;
      return act(turn);
    };
  };
}

const AT_THE_DEVELOPER = { step: 'developer', status: 'doing' } as const;

const SLICES_JOIN: ReplayScenario = {
  name: 'two slices run and join',
  spec: AT_THE_DEVELOPER,
  plan: TWO_SLICES,
  notes: developerNote,
  calls: [{ kind: 'start', last: 'postmortem' }],
};

const STALLED_SLICE: ReplayScenario = {
  name: 'a stalled slice suspends, and the resume restarts it',
  spec: AT_THE_DEVELOPER,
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
};

export const SLICE_SCENARIOS: readonly ReplayScenario[] = [
  SLICES_JOIN,
  STALLED_SLICE,
  {
    name: 'three slices over two agents at once run in two rounds',
    spec: AT_THE_DEVELOPER,
    plan: slicePlan(3, '**Built by:** an orchestrator over 2 agents (owner, 2026-12-01)'),
    notes: developerNote,
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'six slices with no count suspend, and the resume asks the count and runs them in rounds',
    spec: AT_THE_DEVELOPER,
    plan: slicePlan(6),
    notes: developerNote,
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem', answers: [{ key: 'count', words: '4' }] },
    ],
  },
  {
    name: 'a slice at its usage limit stops the first round, and the resume runs the half-done set',
    spec: AT_THE_DEVELOPER,
    plan: slicePlan(3, '**Built by:** an orchestrator over 2 agents (owner, 2026-12-01)'),
    notes: developerNote,
    script: onceFor('S2', async (turn) => {
      await turn.stop({ stop: 'usage-limit', detail: 'at 12:00' });
      return ended();
    }),
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem' },
    ],
  },
  {
    name: 'a failed slice fails the spec after the other slice ends',
    spec: AT_THE_DEVELOPER,
    plan: TWO_SLICES,
    notes: developerNote,
    script: onceFor('S1', async () => ({ kind: 'failed', sessionId: '', reason: 'the slice broke' })),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
  {
    name: 'a slice that asks the away owner suspends, and the answered resume finishes the set',
    spec: AT_THE_DEVELOPER,
    plan: TWO_SLICES,
    notes: developerNote,
    script: onceFor('S1', async (turn) => {
      await turn.record.setSection('developer', 'Clarify', '### A1 — keep the store?\n**Answer:** —');
      await turn.ask([STORE_QUESTION]);
      return ended('asked the owner');
    }),
    calls: [
      { kind: 'start', last: 'postmortem' },
      { kind: 'resume', last: 'postmortem', answers: [{ key: 'keep', words: 'keep it' }] },
    ],
  },
  {
    name: 'the join sends a slice back, and only that slice runs again',
    spec: AT_THE_DEVELOPER,
    plan: TWO_SLICES,
    notes: developerNote,
    script: onceAt('developer', 'control', async () => ended('slice back: S2: the printer drops the last line')),
    calls: [{ kind: 'start', last: 'postmortem' }],
  },
];

export const REPLAY_SCENARIOS: readonly ReplayScenario[] = [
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
  SLICES_JOIN,
  STALLED_SLICE,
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
