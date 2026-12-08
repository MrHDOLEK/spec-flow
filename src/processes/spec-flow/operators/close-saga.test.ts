import { describe, expect, it } from 'vitest';
import type { SequenceRecord } from '../../../core/process-engine/operators/index.ts';
import { sequencesAfter } from '../../../core/process-engine/reducers/index.ts';
import { NO_PROGRESS, type Sequences } from '../../../core/process-engine/values/index.ts';
import { CLOSE_ITEM, CLOSE_SEQUENCE, type CloseItem } from '../values/index.ts';
import { CLOSE_STEP_ITEMS, type CloseWork, closeSaga } from './close-saga.ts';

class Killed extends Error {}

type World = { closed: boolean; postmortemEnded: boolean; readonly acts: Map<CloseItem, number>; killAfterAct?: CloseItem | undefined };

type Store = { saved: Sequences | undefined; marks: number; readonly killAt: number };

function closeWork(world: World): CloseWork {
  const acted = (item: CloseItem): void => {
    world.acts.set(item, (world.acts.get(item) ?? 0) + 1);
    if (world.killAfterAct !== item) return;
    world.killAfterAct = undefined;
    throw new Killed();
  };
  return {
    opensPullRequest: true,
    closeTurn: async () => {
      acted(CLOSE_ITEM.closeTurn);
      return 'ended';
    },
    closeSpec: async () => {
      world.closed = true;
      acted(CLOSE_ITEM.specClosed);
    },
    specClosed: async () => world.closed,
    moveCardDone: async () => acted(CLOSE_ITEM.cardDone),
    deleteSummary: async () => acted(CLOSE_ITEM.summaryDeleted),
    postmortem: async () => {
      world.postmortemEnded = true;
      acted(CLOSE_ITEM.postmortemTurn);
    },
    postmortemEnded: async () => world.postmortemEnded,
    commitSpec: async () => acted(CLOSE_ITEM.specCommitted),
    pullRequest: async () => acted(CLOSE_ITEM.pullRequest),
    closeWorktree: async () => acted(CLOSE_ITEM.worktreeClosed),
  };
}

function processRecord(store: Store): SequenceRecord {
  let sequences = store.saved;
  return {
    progress: (sequence) => sequences?.[sequence] ?? NO_PROGRESS,
    apply: async (event) => {
      sequences = sequencesAfter(sequences, event);
      store.saved = sequences;
      store.marks += 1;
      if (store.marks === store.killAt) throw new Killed();
    },
  };
}

async function closeWithResumes(world: World, store: Store): Promise<number> {
  let resumes = 0;
  for (;;) {
    const range = world.closed ? CLOSE_STEP_ITEMS.postmortem : CLOSE_STEP_ITEMS.close;
    const [first, last] = range;
    try {
      const outcome = await closeSaga(closeWork(world)).items(first, last, processRecord(store));
      if (outcome.kind !== 'done') throw new Error(`${outcome.kind} at ${outcome.item}`);
      if (range === CLOSE_STEP_ITEMS.postmortem) return resumes;
    } catch (error) {
      if (!(error instanceof Killed)) throw error;
      resumes += 1;
    }
  }
}

const ITEMS = Object.values(CLOSE_ITEM);

const WORLD_CHECKED_ITEMS = [CLOSE_ITEM.specClosed, CLOSE_ITEM.postmortemTurn];

describe(`${CLOSE_SEQUENCE} resumes after kill`, () => {
  it.each(ITEMS.map((item, index) => [item, index + 1] as const))('a kill after %s resumes at the next item and runs every item once', async (_item, killAt) => {
    const world: World = { closed: false, postmortemEnded: false, acts: new Map() };
    const store: Store = { saved: undefined, marks: 0, killAt };

    const resumes = await closeWithResumes(world, store);

    expect({ resumes, acts: Object.fromEntries(world.acts), done: store.saved?.close?.done }).toEqual({
      resumes: 1,
      acts: Object.fromEntries(ITEMS.map((item) => [item, 1])),
      done: ITEMS,
    });
  });

  it.each(WORLD_CHECKED_ITEMS)('a kill between the act and the mark of %s, which its world check sees, acts once and marks every item', async (item) => {
    const world: World = { closed: false, postmortemEnded: false, acts: new Map(), killAfterAct: item };
    const store: Store = { saved: undefined, marks: 0, killAt: 0 };

    const resumes = await closeWithResumes(world, store);

    expect({ resumes, acts: Object.fromEntries(world.acts), done: store.saved?.close?.done }).toEqual({
      resumes: 1,
      acts: Object.fromEntries(ITEMS.map((each) => [each, 1])),
      done: ITEMS,
    });
  });
});
