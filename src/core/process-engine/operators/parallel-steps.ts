export type BranchLead<Item, End> =
  | { readonly kind: 'branches'; readonly items: readonly Item[]; readonly concurrency: number }
  | { readonly kind: 'ended'; readonly end: End };

export type StepBranches<Item, Result, End> = {
  lead(): Promise<BranchLead<Item, End>>;
  branch(item: Item): Promise<Result>;
  join(results: readonly Result[]): Promise<End>;
};

export class ParallelSteps<Item, Result, End> {
  readonly #branches: StepBranches<Item, Result, End>;

  constructor(branches: StepBranches<Item, Result, End>) {
    this.#branches = branches;
  }

  async steps(): Promise<End> {
    const lead = await this.#branches.lead();
    if (lead.kind === 'ended') return lead.end;
    return this.#branches.join(await this.#taken(lead.items, lead.concurrency));
  }

  async #taken(items: readonly Item[], concurrency: number): Promise<Result[]> {
    const results: Result[] = [];
    const queue = items.entries();
    let failed = false;
    const lane = async (): Promise<void> => {
      for (const [index, item] of queue) {
        try {
          results[index] = await this.#branches.branch(item);
        } catch (error) {
          failed = true;
          throw error;
        }
        if (failed) return;
      }
    };
    const lanes = Math.min(Math.max(concurrency, 1), items.length);
    await Promise.all(Array.from({ length: lanes }, lane));
    return results;
  }
}
