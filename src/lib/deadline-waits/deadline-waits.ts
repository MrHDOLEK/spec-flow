import type { Clock } from '../clock/index.ts';

export type WaitEnd<Reply> = { readonly kind: 'settled'; readonly reply: Reply } | { readonly kind: 'expired' } | { readonly kind: 'withdrawn' };

type OpenWait<Reply> = {
  readonly ms: number;
  readonly end: (outcome: WaitEnd<Reply>) => void;
  readonly deadline: AbortController;
};

export class DeadlineWaits<Item, Reply> {
  readonly #clock: Clock;
  readonly #open = new Map<Item, OpenWait<Reply>>();
  readonly #shown = new Set<Item>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  open(item: Item, ms: number): Promise<WaitEnd<Reply>> {
    if (this.#open.has(item)) throw new Error('DeadlineWaits.open: this item is already open');
    return new Promise((end) => {
      this.#open.set(item, { ms, end, deadline: new AbortController() });
    });
  }

  shown(item: Item): void {
    const wait = this.#open.get(item);
    if (wait === undefined || this.#shown.has(item)) return;
    this.#shown.add(item);
    this.#clock.after(wait.ms, wait.deadline.signal).then(
      () => {
        if (this.#open.get(item) === wait) this.#end(item, { kind: 'expired' });
      },
      () => undefined,
    );
  }

  settle(item: Item, reply: Reply): boolean {
    return this.#end(item, { kind: 'settled', reply });
  }

  withdraw(item: Item): boolean {
    return this.#end(item, { kind: 'withdrawn' });
  }

  withdrawAll(): Item[] {
    const items = [...this.#open.keys()];
    for (const item of items) this.withdraw(item);
    return items;
  }

  #end(item: Item, outcome: WaitEnd<Reply>): boolean {
    const wait = this.#open.get(item);
    if (wait === undefined) return false;
    this.#open.delete(item);
    this.#shown.delete(item);
    wait.deadline.abort();
    wait.end(outcome);
    return true;
  }
}
