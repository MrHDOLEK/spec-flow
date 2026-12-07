import { FLOW_SERVER_NAME } from '../processes/spec-flow/values/index.ts';
import type { MeterEvent } from '../core/process-engine/values/index.ts';

export const WRITE_HAND_OFF = 'write_hand_off';

export const HAND_OFF_MESSAGE =
  'Context limit reached. Write your hand-off now with `write_hand_off`: the key findings, the decisions, the open items and the next step. Then end your turn.';

const HAND_OFF_TOOLS: ReadonlySet<string> = new Set([WRITE_HAND_OFF, `mcp__${FLOW_SERVER_NAME}__${WRITE_HAND_OFF}`]);

export type SessionStart = 'first' | 'go-on' | 'fresh';

export type LimitRaiser = { raise(): void };

export type HandOffSettings = {
  name: string | undefined;
  graceCalls: number;
  start: SessionStart;
  raiser: LimitRaiser;
};

export type CallVerdict = { kind: 'pass' } | { kind: 'deny'; reason: string };

export type MeterAction = 'end-step' | undefined;

export type ContextLimitEnd =
  | { kind: 'none' }
  | { kind: 'hand-off'; name: string; written: boolean; next: 'ask' | 'fresh' }
  | { kind: 'critic-restart' };

type GuardState = 'below' | 'due' | 'sent' | 'critic-at-limit';

const PASS: CallVerdict = { kind: 'pass' };

export function isHandOffTool(tool: string): boolean {
  return HAND_OFF_TOOLS.has(tool);
}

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
      this.#state = 'critic-at-limit';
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

  decide(tool: string): CallVerdict {
    if (this.#state !== 'sent' || isHandOffTool(tool)) return PASS;
    this.#calls += 1;
    return this.#calls > this.#settings.graceCalls ? { kind: 'deny', reason: HAND_OFF_MESSAGE } : PASS;
  }

  wrote(): void {
    this.#written = true;
  }

  ending(): ContextLimitEnd {
    if (this.#state === 'critic-at-limit') return { kind: 'critic-restart' };
    const name = this.#settings.name;
    if (this.#state !== 'sent' || name === undefined) return { kind: 'none' };
    const next = this.#written && this.#raised ? 'fresh' : 'ask';
    return { kind: 'hand-off', name, written: this.#written, next };
  }
}
