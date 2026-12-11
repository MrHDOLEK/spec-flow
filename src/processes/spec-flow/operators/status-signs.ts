import type { EngineResult, ProgramState } from '#engine/values';
import type { QueuedPrompt } from '../values/index.ts';
import { programStateOf } from '../rules/index.ts';

export type StatusSignsParts = {
  readonly specId: string;
  show(state: ProgramState): void;
  done?(agentKey: string): void;
  ownerOf(owner: string): string;
};

function sameState(one: ProgramState | undefined, other: ProgramState): boolean {
  return one !== undefined && one.state === other.state && one.kind === other.kind && one.text === other.text;
}

export class StatusSigns {
  readonly #parts: StatusSignsParts;
  readonly #waiting: QueuedPrompt[] = [];
  #working = 0;
  #finished: string | undefined;
  #over = false;
  #shown: ProgramState | undefined;

  constructor(parts: StatusSignsParts) {
    this.#parts = parts;
    this.#report();
  }

  waiting(prompt: QueuedPrompt): void {
    this.#waiting.push(prompt);
    this.#finished = undefined;
    this.#report();
  }

  answered(prompt: QueuedPrompt): void {
    const at = this.#waiting.indexOf(prompt);
    if (at < 0) return;
    this.#waiting.splice(at, 1);
    this.#report();
  }

  launchStarted(): void {
    this.#working += 1;
    this.#finished = undefined;
    this.#report();
  }

  launchEnded(): void {
    this.#working = Math.max(0, this.#working - 1);
    this.#report();
  }

  finished(who: string): void {
    this.#finished = who;
    this.#parts.done?.(this.#parts.ownerOf(who));
    this.#report();
  }

  hungUp(): void {
    this.#over = true;
  }

  ended(result: EngineResult): boolean {
    if (this.#over) return false;
    this.#over = true;
    const state = programStateOf({ specId: this.#parts.specId, waiting: [], working: 0, finished: undefined, end: result });
    if (!state) return false;
    this.#send(state);
    return true;
  }

  #report(): void {
    if (this.#over) return;
    const waiting = this.#waiting.map((prompt) => ({ ...prompt, owner: this.#parts.ownerOf(prompt.owner) }));
    const state = programStateOf({ specId: this.#parts.specId, waiting, working: this.#working, finished: this.#finished });
    if (state) this.#send(state);
  }

  #send(state: ProgramState): void {
    if (sameState(this.#shown, state)) return;
    this.#shown = state;
    this.#parts.show(state);
  }
}
