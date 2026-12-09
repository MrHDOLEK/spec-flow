import type { ContextLimitEnd, MeterEvent, SessionStart } from '../values/index.ts';

export const HAND_OFF_MESSAGE =
  'Context limit reached. Write your hand-off now with `write_hand_off`: the key findings, the decisions, the open items and the next step. Then end your turn.';

export type LimitRaiser = { raise(): void };

export type HandOffSettings = {
  name: string | undefined;
  tools: ReadonlySet<string>;
  graceCalls: number;
  start: SessionStart;
  raiser: LimitRaiser;
};

export type HandOffCallVerdict = { kind: 'pass' } | { kind: 'deny'; reason: string };

export type MeterAction = 'end-step' | undefined;

type GuardState = 'below' | 'due' | 'sent' | 'unnamed-at-limit';

const PASS: HandOffCallVerdict = { kind: 'pass' };

export class HandOffGuard {
  readonly #settings: HandOffSettings;
  #state: GuardState = 'below';
  #calls = 0;
  #written = false;
  #raised: boolean;
  #firstReading = true;

  constructor(settings: HandOffSettings) {
    this.#settings = settings;
    this.#raised = settings.start === 'go-on';
  }

  get messageSent(): boolean {
    return this.#state === 'sent';
  }

  metered(event: MeterEvent): MeterAction {
    const first = this.#firstReading;
    this.#firstReading = false;
    if (!event.atLimit || this.#state !== 'below') return undefined;
    if (this.#settings.name === undefined) {
      this.#state = 'unnamed-at-limit';
      return 'end-step';
    }
    if (first && this.#settings.start === 'fresh' && !this.#raised) {
      this.#raised = true;
      this.#settings.raiser.raise();
      return undefined;
    }
    this.#state = 'due';
    return undefined;
  }

  message(): string | undefined {
    if (this.#state !== 'due') return undefined;
    this.#state = 'sent';
    return HAND_OFF_MESSAGE;
  }

  decide(tool: string): HandOffCallVerdict {
    if (this.#state !== 'sent' || this.#settings.tools.has(tool)) return PASS;
    this.#calls += 1;
    return this.#calls > this.#settings.graceCalls ? { kind: 'deny', reason: HAND_OFF_MESSAGE } : PASS;
  }

  wrote(): void {
    this.#written = true;
  }

  ending(): ContextLimitEnd {
    if (this.#state === 'unnamed-at-limit') return { kind: 'restart' };
    const name = this.#settings.name;
    if (this.#state !== 'sent' || name === undefined) return { kind: 'none' };
    const next = this.#written && this.#raised ? 'fresh' : 'ask';
    return { kind: 'hand-off', name, written: this.#written, next };
  }
}
