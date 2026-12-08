import type { StreamEvent } from '../adapters/coding-agent/index.ts';
import type { RunnerEvent, TokenUsage, MeterEvent } from '../core/process-engine/values/index.ts';
import type { MeterSink } from '../core/process-engine/io/index.ts';
import type { ModelWindows } from './model-windows.ts';

const LIMIT_SHARE_OF_WINDOW = 0.8;
const RAISED_SHARE_OF_WINDOW = 0.95;
const COMPACT_BOUNDARY = 'compact_boundary';

export const PROFILE_DEFAULT_MODEL = 'default';

export type MeterSettings = {
  owner: string;
  actor: string;
  slice?: string | undefined;
  model?: string | undefined;
  limitTokens: number;
  windowTokens: number;
  windows: ModelWindows;
  sink: MeterSink;
  raised?: boolean | undefined;
  now?: () => Date;
};

type ClaudeMessage = { id?: unknown; model?: unknown; usage?: Record<string, unknown> };
type ModelUsage = Record<string, { contextWindow?: unknown }>;

export function effectiveLimit(limitTokens: number, windowTokens: number): number {
  return Math.min(limitTokens, Math.floor(windowTokens * LIMIT_SHARE_OF_WINDOW));
}

export function raisedLimit(windowTokens: number): number {
  return Math.floor(windowTokens * RAISED_SHARE_OF_WINDOW);
}

function tokens(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function claudeContextInUse(usage: Record<string, unknown>): number {
  return tokens(usage.input_tokens) + tokens(usage.cache_read_input_tokens) + tokens(usage.cache_creation_input_tokens);
}

function runnerContextInUse(usage: TokenUsage): number {
  return tokens(usage.uncachedInputTokens) + tokens(usage.cacheReadTokens) + tokens(usage.cacheCreationTokens);
}

function subAgentTurn(parent: unknown): boolean {
  return typeof parent === 'string' && parent !== '';
}

function resultWindows(event: StreamEvent): Record<string, number> {
  const usage = event.modelUsage;
  if (typeof usage !== 'object' || usage === null) return {};
  return Object.fromEntries(
    Object.entries(usage as ModelUsage)
      .map(([model, entry]): [string, number] => [model, tokens(entry?.contextWindow)])
      .filter(([, window]) => window > 0),
  );
}

export function compactedTokens(event: StreamEvent): number | undefined {
  if (event.type !== 'system' || event.subtype !== COMPACT_BOUNDARY) return undefined;
  const metadata = event.compact_metadata as { pre_tokens?: unknown } | undefined;
  return tokens(metadata?.pre_tokens);
}

export class ContextMeter {
  readonly #settings: MeterSettings;
  readonly #now: () => Date;
  #window: number;
  #raised: boolean;
  #used = 0;
  #mainModel: string | undefined;
  #lastMessage: string | undefined;

  constructor(settings: MeterSettings) {
    this.#settings = settings;
    this.#now = settings.now ?? (() => new Date());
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

  stream(event: StreamEvent): void {
    if (event.type === 'assistant') {
      if (subAgentTurn(event.parent_tool_use_id)) return;
      const message = event.message as ClaudeMessage | undefined;
      if (!message?.usage) return;
      const id = typeof message.id === 'string' ? message.id : undefined;
      this.#reading(claudeContextInUse(message.usage), typeof message.model === 'string' ? message.model : undefined, id);
      return;
    }
    if (event.type === 'result') {
      this.#recordWindows(resultWindows(event));
      return;
    }
    if (compactedTokens(event) !== undefined) this.restart();
  }

  runner(event: RunnerEvent): void {
    if (event.kind === 'usage') {
      if (subAgentTurn(event.parentToolUseId)) return;
      this.#reading(runnerContextInUse(event.usage), event.model, undefined);
      return;
    }
    if (event.kind === 'result') this.#recordWindows(event.windows);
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

  #profileModel(): string {
    return this.#settings.model ?? PROFILE_DEFAULT_MODEL;
  }

  #reading(used: number, model: string | undefined, messageId: string | undefined): void {
    if (model) this.#mainModel = model;
    const repeated = messageId !== undefined && messageId === this.#lastMessage && used === this.#used;
    this.#lastMessage = messageId;
    if (repeated) return;
    this.#used = used;
    this.#emit();
  }

  #recordWindows(windows: Record<string, number>): void {
    const entries = Object.entries(windows).filter(([, window]) => tokens(window) > 0);
    for (const [model, window] of entries) this.#settings.windows.record(model, window);
    const main = this.#mainModel === undefined ? undefined : windows[this.#mainModel];
    const only = entries.length === 1 ? entries[0]?.[1] : undefined;
    const window = main ?? only;
    if (window === undefined) return;
    this.#settings.windows.record(this.#profileModel(), window);
    this.#window = window;
    this.#emit();
  }

  #emit(): void {
    const { owner, actor, slice } = this.#settings;
    const limitTokens = this.limitTokens;
    const event: MeterEvent = {
      at: this.#now(),
      owner,
      actor,
      ...(slice === undefined ? {} : { slice }),
      usedTokens: this.#used,
      limitTokens,
      windowTokens: this.#window,
      atLimit: this.#used >= limitTokens,
    };
    this.#settings.sink(event);
  }
}
