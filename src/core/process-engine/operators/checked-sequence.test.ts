import { describe, expect, it } from 'vitest';
import { sequencesAfter } from '../reducers/index.ts';
import { NO_PROGRESS, type SequenceEvent, type Sequences } from '../values/index.ts';
import { type CheckedItem, CheckedSequence, ItemStopped, type SequenceRecord } from './checked-sequence.ts';

const NAME = 'saga';

type Trail = { readonly steps: string[]; readonly events: SequenceEvent[]; sequences: Sequences | undefined };

function memoryRecord(trail: Trail): SequenceRecord {
  return {
    progress: (sequence) => trail.sequences?.[sequence] ?? NO_PROGRESS,
    apply: async (event) => {
      trail.events.push(event);
      trail.sequences = sequencesAfter(trail.sequences, event);
    },
  };
}

function item(name: string, trail: Trail, answer: 'passes' | 'refuses' | 'stops' | 'skips' = 'passes'): CheckedItem {
  return {
    name,
    check: async () => answer === 'skips',
    act: async (facts) => {
      trail.steps.push(`act ${name}`);
      if (answer === 'stops') throw new ItemStopped();
      return facts;
    },
    readBack: async () => (answer === 'refuses' ? 'not written' : undefined),
    undo: async () => {
      trail.steps.push(`undo ${name}`);
    },
  };
}

function itemWithoutUndo(name: string, trail: Trail): CheckedItem {
  const { check, act, readBack } = item(name, trail);
  return { name, check, act, readBack };
}

function emptyTrail(): Trail {
  return { steps: [], events: [], sequences: undefined };
}

describe('checked sequence', () => {
  it('a stop ends at the current item with no undo and no mark', async () => {
    const trail = emptyTrail();
    const sequence = new CheckedSequence(NAME, [item('first', trail), item('second', trail, 'stops'), item('third', trail)], 'third');

    const outcome = await sequence.items('first', 'third', memoryRecord(trail));

    expect({ outcome, steps: trail.steps, done: trail.sequences?.[NAME]?.done }).toEqual({
      outcome: { kind: 'stopped', item: 'second' },
      steps: ['act first', 'act second'],
      done: ['first'],
    });
  });

  it('a refusal before the pivot undoes the done items and takes out of the progress only those with an undo', async () => {
    const trail = emptyTrail();
    const items = [itemWithoutUndo('kept', trail), item('first', trail), item('second', trail, 'refuses'), item('third', trail)];
    const sequence = new CheckedSequence(NAME, items, 'third');

    const outcome = await sequence.items('kept', 'third', memoryRecord(trail));

    expect({ outcome, steps: trail.steps, done: trail.sequences?.[NAME]?.done }).toEqual({
      outcome: { kind: 'refused', item: 'second', reason: 'not written' },
      steps: ['act kept', 'act first', 'act second', 'undo second', 'undo first'],
      done: ['kept'],
    });
  });

  it('an item that its check skips gets a done mark', async () => {
    const trail = emptyTrail();
    const sequence = new CheckedSequence(NAME, [item('first', trail), item('second', trail, 'skips'), item('third', trail)], 'third');

    await sequence.items('first', 'third', memoryRecord(trail));

    expect({ steps: trail.steps, done: trail.sequences?.[NAME]?.done }).toEqual({
      steps: ['act first', 'act third'],
      done: ['first', 'second', 'third'],
    });
  });

  it('an item before the start of the range that has no mark gets a done mark without an act', async () => {
    const trail = emptyTrail();
    const sequence = new CheckedSequence(NAME, [item('first', trail), item('second', trail), item('third', trail)], 'third');

    await sequence.items('third', 'third', memoryRecord(trail));

    expect({ steps: trail.steps, done: trail.sequences?.[NAME]?.done }).toEqual({
      steps: ['act third'],
      done: ['first', 'second', 'third'],
    });
  });
});
