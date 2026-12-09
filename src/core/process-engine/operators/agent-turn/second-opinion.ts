import type { BranchEnd } from '../decided-loop.ts';

export type OpinionParts<Opinion, End> = {
  due(): Promise<BranchEnd<End>>;
  asked(): Promise<Opinion>;
  findings(opinion: Opinion): string | undefined;
  keep(findings: string): Promise<End>;
  unheard(opinion: Opinion): Promise<End>;
};

export class SecondOpinion<Opinion, End> {
  readonly #parts: OpinionParts<Opinion, End>;

  constructor(parts: OpinionParts<Opinion, End>) {
    this.#parts = parts;
  }

  async opinion(): Promise<End> {
    const due = await this.#parts.due();
    if (due.kind === 'ended') return due.end;
    const opinion = await this.#parts.asked();
    const findings = this.#parts.findings(opinion);
    if (findings === undefined) return this.#parts.unheard(opinion);
    return this.#parts.keep(findings);
  }
}
