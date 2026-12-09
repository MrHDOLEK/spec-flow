import type { ModelWindows } from '../io/index.ts';
import type { MeterReading, RunnerEvent, TokenUsage } from '../values/index.ts';

const LIMIT_SHARE_OF_WINDOW = 0.8;
const RAISED_SHARE_OF_WINDOW = 0.95;

const PROFILE_DEFAULT_MODEL = 'default';

export type MeterSettings = {
  model?: string | undefined;
  limitTokens: number;
  windowTokens: number;
  windows: ModelWindows;
  sink: (reading: MeterReading) => void;
  raised?: boolean | undefined;
  now: () => Date;
};

function effectiveLimit(limitTokens: number, windowTokens: number): number {
  return Math.min(limitTokens, Math.floor(windowTokens * LIMIT_SHARE_OF_WINDOW));
}

function raisedLimit(windowTokens: number): number {
  return Math.floor(windowTokens * RAISED_SHARE_OF_WINDOW);
}

export function meterTokens(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function usageInContext(usage: TokenUsage): number {
  return meterTokens(usage.uncachedInputTokens) + meterTokens(usage.cacheReadTokens) + meterTokens(usage.cacheCreationTokens);
}

export function nestedAgentCall(parent: unknown): boolean {
  return typeof parent === 'string' && parent !== '';
}

export class ContextMeter {
  readonly #settings: MeterSettings;
  #window: number;
  #raised: boolean;
  #used = 0;
  #mainModel: string | undefined;
  #lastMessage: string | undefined;

  constructor(settings: MeterSettings) {
    this.#settings = settings;
    this.#window = settings.windows.window(this.#profileModel()) ?? settings.windowTokens;
    this.#raised = settings.raised ?? false;
  }

  get usedTokens(): number {
    return this.#used;
  }

  get windowTokens(): number {
    return this.#window;
  }

  get limitTokens(): number {
    return this.#raised ? raisedLimit(this.#window) : effectiveLimit(this.#settings.limitTokens, this.#window);
  }

  get atLimit(): boolean {
    return this.#used >= this.limitTokens;
  }

  runner(event: RunnerEvent): void {
    if (event.kind === 'usage') {
      if (nestedAgentCall(event.parentToolUseId)) return;
      this.measured(usageInContext(event.usage), event.model, undefined);
      return;
    }
    if (event.kind === 'result') this.windowsSeen(event.windows);
  }

  raise(): void {
    this.#raised = true;
    this.#emit();
  }

  restart(): void {
    this.#used = 0;
    this.#lastMessage = undefined;
    this.#emit();
  }

  measured(used: number, model: string | undefined, messageId: string | undefined): void {
    if (model) this.#mainModel = model;
    const repeated = messageId !== undefined && messageId === this.#lastMessage && used === this.#used;
    this.#lastMessage = messageId;
    if (repeated) return;
    this.#used = used;
    this.#emit();
  }

  windowsSeen(windows: Record<string, number>): void {
    const entries = Object.entries(windows).filter(([, window]) => meterTokens(window) > 0);
    for (const [model, window] of entries) this.#settings.windows.record(model, window);
    const main = this.#mainModel === undefined ? undefined : windows[this.#mainModel];
    const only = entries.length === 1 ? entries[0]?.[1] : undefined;
    const window = main ?? only;
    if (window === undefined) return;
    this.#settings.windows.record(this.#profileModel(), window);
    this.#window = window;
    this.#emit();
  }

  #profileModel(): string {
    return this.#settings.model ?? PROFILE_DEFAULT_MODEL;
  }

  #emit(): void {
    const limitTokens = this.limitTokens;
    this.#settings.sink({ at: this.#settings.now(), usedTokens: this.#used, limitTokens, windowTokens: this.#window, atLimit: this.#used >= limitTokens });
  }
}
