import { inSequence, type ItemMark, type SequenceItem } from '../../../lib/write-sequence/index.ts';
import type { SequenceEvent, SequenceFacts, SequenceProgress } from '../values/index.ts';

export type CheckedItem = {
  readonly name: string;
  check(facts: SequenceFacts): Promise<boolean>;
  act(facts: SequenceFacts): Promise<SequenceFacts>;
  readBack(facts: SequenceFacts): Promise<string | undefined>;
  undo?(facts: SequenceFacts): Promise<void>;
};

export type SequenceRecord = {
  progress(sequence: string): SequenceProgress;
  apply(event: SequenceEvent): Promise<void>;
};

export type SequenceOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly item: string; readonly reason: string }
  | { readonly kind: 'stopped'; readonly item: string };

export class ItemStopped extends Error {}

type ItemWindow = { readonly from: number; readonly record: SequenceRecord; current: string };

export class CheckedSequence {
  readonly #name: string;
  readonly #items: readonly CheckedItem[];
  readonly #pivot: string;

  constructor(name: string, items: readonly CheckedItem[], pivot: string) {
    this.#name = name;
    this.#items = items;
    this.#pivot = pivot;
  }

  async items(first: string, last: string, record: SequenceRecord): Promise<SequenceOutcome> {
    const window: ItemWindow = { from: this.#indexOf(first), record, current: first };
    const listed = this.#items.slice(0, this.#indexOf(last) + 1).map((item, index) => this.#sequenceItem(item, index, window));
    let outcome: SequenceOutcome = { kind: 'done' };
    try {
      await inSequence(listed, record.progress(this.#name).facts, (mark, facts) => this.#marked(mark, facts, record), async (refused) => {
        outcome = { kind: 'refused', item: refused.item, reason: refused.reason };
      });
      return outcome;
    } catch (error) {
      if (error instanceof ItemStopped) return { kind: 'stopped', item: window.current };
      throw error;
    }
  }

  #indexOf(item: string): number {
    const index = this.#items.findIndex((candidate) => candidate.name === item);
    if (index < 0) throw new Error(`the sequence ${this.#name} has no item ${item}`);
    return index;
  }

  #sequenceItem(item: CheckedItem, index: number, window: ItemWindow): SequenceItem<SequenceFacts> {
    const undo = item.undo?.bind(item);
    return {
      name: item.name,
      pivot: item.name === this.#pivot,
      isDone: async (facts) => {
        if (window.record.progress(this.#name).done.includes(item.name)) return true;
        if (index >= window.from && !(await item.check(facts))) return false;
        await this.#marked({ item: item.name, mark: 'done' }, facts, window.record);
        return true;
      },
      act: async (facts) => {
        window.current = item.name;
        return item.act(facts);
      },
      readBack: (facts) => item.readBack(facts),
      ...(undo ? { undo } : {}),
    };
  }

  async #marked(mark: ItemMark, facts: SequenceFacts, record: SequenceRecord): Promise<void> {
    if (mark.mark === 'done') {
      await record.apply({ kind: 'item-done', sequence: this.#name, item: mark.item, facts });
      return;
    }
    if (this.#items.find((item) => item.name === mark.item)?.undo) await record.apply({ kind: 'item-undone', sequence: this.#name, item: mark.item });
  }
}
