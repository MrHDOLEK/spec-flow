import type { BranchEnd } from './decided-loop.ts';

export type TaskWork<End> = { run(): Promise<BranchEnd<End>> };

export class TaskStep<End> {
  readonly #works: readonly TaskWork<End>[];
  readonly #done: End;

  constructor(works: readonly TaskWork<End>[], done: End) {
    this.#works = works;
    this.#done = done;
  }

  async run(): Promise<End> {
    for (const work of this.#works) {
      const ended = await work.run();
      if (ended.kind === 'ended') return ended.end;
    }
    return this.#done;
  }
}
