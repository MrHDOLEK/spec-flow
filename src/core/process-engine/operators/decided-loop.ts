export type Decided<Branch> = { readonly kind: 'branch'; readonly branch: Branch } | { readonly kind: 'finished' };

export type BranchEnd<End> = { readonly kind: 'onward' } | { readonly kind: 'ended'; readonly end: End };

export type LoopBranches<Branch, End> = {
  decide(): Promise<Decided<Branch>>;
  finish(): Promise<End>;
  mark(decided: Decided<Branch>): Promise<string>;
  take(branch: Branch): Promise<BranchEnd<End>>;
  held(): Promise<BranchEnd<End>>;
  stalled(branch: Branch): Promise<End>;
};

export const ONWARD: BranchEnd<never> = { kind: 'onward' };

export class DecidedLoop<Branch, End> {
  readonly #branches: LoopBranches<Branch, End>;
  readonly #idleLimit: number;

  constructor(branches: LoopBranches<Branch, End>, idleLimit: number) {
    this.#branches = branches;
    this.#idleLimit = idleLimit;
  }

  async loop(): Promise<End> {
    let idle = 0;
    for (;;) {
      const decided = await this.#branches.decide();
      if (decided.kind === 'finished') return this.#branches.finish();
      const before = await this.#branches.mark(decided);
      const taken = await this.#branches.take(decided.branch);
      if (taken.kind === 'ended') return taken.end;
      const held = await this.#branches.held();
      if (held.kind === 'ended') return held.end;
      idle = (await this.#branches.mark(await this.#branches.decide())) === before ? idle + 1 : 0;
      if (idle >= this.#idleLimit) return this.#branches.stalled(decided.branch);
    }
  }
}
