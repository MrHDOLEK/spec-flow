import type { LineRecorder } from '../storage/index.ts';

export type ClaimedLines<Claim> = {
  claim(document: string, line: string): Claim;
  withdraw(claim: Claim): void;
};

export type RecordedAppendParts<Claim> = {
  readonly lines: ClaimedLines<Claim>;
  readonly save: (line: string) => Promise<void>;
};

export class RecordedAppend<Claim> {
  readonly #parts: RecordedAppendParts<Claim>;

  constructor(parts: RecordedAppendParts<Claim>) {
    this.#parts = parts;
  }

  async append<T>(document: string, write: (recorder: LineRecorder) => Promise<T>): Promise<T> {
    let recorded: { readonly claim: Claim; readonly line: string } | undefined;
    try {
      return await write(async (line) => {
        recorded = { claim: this.#parts.lines.claim(document, line), line };
        await this.#parts.save(line);
      });
    } catch (error) {
      if (recorded) {
        this.#parts.lines.withdraw(recorded.claim);
        await this.#parts.save(recorded.line);
      }
      throw error;
    }
  }
}
