import type { ChunkType } from '@mastra/core/stream';
import type { ProcessInputStepArgs, ProcessLLMRequestArgs, ProcessOutputStreamArgs, Processor } from '@mastra/core/processors';
import type { ToldWordsTaker } from '../../core/process-engine/operators/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';

const KEPT_KEYS = new Set(['type', 'role', 'toolCallId', 'toolName', 'mediaType', 'id']);

function redactedDeep(value: unknown, redactor: Redactor): unknown {
  if (typeof value === 'string') return redactor.redact(value);
  if (Array.isArray(value)) return value.map((item) => redactedDeep(item, redactor));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, KEPT_KEYS.has(key) ? item : redactedDeep(item, redactor)]));
}

export class ToldWordsProcessor implements Processor<'spec-run-told-words'> {
  readonly id = 'spec-run-told-words';
  readonly #take: ToldWordsTaker;

  constructor(take: ToldWordsTaker) {
    this.#take = take;
  }

  async processInputStep(args: ProcessInputStepArgs) {
    const words = await this.#take();
    if (words === undefined) return undefined;
    args.messageList.add({ role: 'user', content: words }, 'input');
    return args.messageList;
  }
}

export class ModelInputCheck implements Processor<'spec-run-model-input-check'> {
  readonly id = 'spec-run-model-input-check';
  readonly #redactor: Redactor;

  constructor(redactor: Redactor) {
    this.#redactor = redactor;
  }

  async processLLMRequest(args: ProcessLLMRequestArgs) {
    return { prompt: redactedDeep(args.prompt, this.#redactor) as ProcessLLMRequestArgs['prompt'] };
  }
}

export class OutputRedaction implements Processor<'spec-run-output-redaction'> {
  readonly id = 'spec-run-output-redaction';
  readonly #redactor: Redactor;

  constructor(redactor: Redactor) {
    this.#redactor = redactor;
  }

  async processOutputStream(args: ProcessOutputStreamArgs): Promise<ChunkType | null | undefined> {
    const { part } = args;
    if (part.type !== 'text-delta') return part;
    return { ...part, payload: { ...part.payload, text: this.#redactor.redact(part.payload.text) } };
  }
}
