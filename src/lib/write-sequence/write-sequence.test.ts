import { describe, expect, it } from 'vitest';
import { type ItemMark, inSequence, type SequenceItem, type SequenceRefusal } from './index.ts';

type Written = readonly string[];

type Options = { readonly done?: boolean; readonly pivot?: boolean; readonly retry?: number; readonly refusals?: number };

type Recorded = {
  readonly acted: string[];
  readonly marks: string[];
  readonly refusals: SequenceRefusal[];
};

function recorded(): Recorded {
  return { acted: [], marks: [], refusals: [] };
}

function item(name: string, record: Recorded, options: Options = {}): SequenceItem<Written> {
  let refusalsLeft = options.refusals ?? 0;
  return {
    name,
    ...(options.pivot === undefined ? {} : { pivot: options.pivot }),
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    isDone: async () => options.done === true,
    act: async (written) => {
      record.acted.push(name);
      return [...written, name];
    },
    readBack: async () => {
      if (refusalsLeft === 0) return undefined;
      refusalsLeft -= 1;
      return `${name} did not land`;
    },
    undo: async () => {
      record.acted.push(`undo ${name}`);
    },
  };
}

function run(items: readonly SequenceItem<Written>[], record: Recorded): Promise<boolean> {
  return inSequence<Written>(
    items,
    [],
    async (mark: ItemMark, written) => {
      record.marks.push(`${mark.item} ${mark.mark} [${written.join(' ')}]`);
    },
    async (refusal) => {
      record.refusals.push(refusal);
    },
  );
}

describe('write-sequence isolation', () => {
  it('skips the items that are done and marks each item it writes, with the state it reached', async () => {
    const record = recorded();
    const items = [item('first', record, { done: true }), item('second', record), item('third', record)];

    const complete = await run(items, record);

    expect(complete).toBe(true);
    expect(record.acted).toEqual(['second', 'third']);
    expect(record.marks).toEqual(['second done [second]', 'third done [second third]']);
  });

  it('a refusal before the pivot undoes the refused item and the items before it, in reverse, and reports the refusal', async () => {
    const record = recorded();
    const items = [item('first', record, { done: true }), item('second', record), item('third', record, { refusals: 1 }), item('pivot', record, { pivot: true })];

    const complete = await run(items, record);

    expect(complete).toBe(false);
    expect(record.acted).toEqual(['second', 'third', 'undo third', 'undo second', 'undo first']);
    expect(record.marks).toEqual(['second done [second]', 'third undone [second third]', 'second undone [second]', 'first undone []']);
    expect(record.refusals).toEqual([{ item: 'third', reason: 'third did not land' }]);
  });

  it('an item before the pivot gets one try whatever its retry count', async () => {
    const record = recorded();
    const items = [item('early', record, { retry: 2, refusals: 1 }), item('pivot', record, { pivot: true })];

    const complete = await run(items, record);

    expect(complete).toBe(false);
    expect(record.acted).toEqual(['early', 'undo early']);
  });

  it('a refusal after the pivot tries the item again up to its retry count and undoes nothing', async () => {
    const record = recorded();
    const items = [item('pivot', record, { pivot: true }), item('commit', record, { retry: 2, refusals: 2 })];

    const complete = await run(items, record);

    expect(complete).toBe(true);
    expect(record.acted).toEqual(['pivot', 'commit', 'commit', 'commit']);
  });

  it('an item after the pivot that refuses past its retry count stops the sequence with no undo', async () => {
    const record = recorded();
    const items = [item('pivot', record, { pivot: true }), item('commit', record, { retry: 1, refusals: 5 }), item('after', record)];

    const complete = await run(items, record);

    expect(complete).toBe(false);
    expect(record.acted).toEqual(['pivot', 'commit', 'commit']);
    expect(record.refusals).toEqual([{ item: 'commit', reason: 'commit did not land' }]);
  });

  it('an item that throws stops the sequence at that item with no undo', async () => {
    const record = recorded();
    const hangUp = new Error('hung up');
    const items = [
      item('first', record),
      {
        ...item('second', record),
        act: async (): Promise<Written> => {
          throw hangUp;
        },
      },
      item('third', record),
    ];

    const running = run(items, record);

    await expect(running).rejects.toBe(hangUp);
    expect(record.acted).toEqual(['first']);
  });
});
